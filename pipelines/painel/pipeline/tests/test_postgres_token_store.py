"""``PostgresTokenStore`` against a migrated Postgres, as a member of ``trs_job``.

Needs ``PAINEL_TEST_ADMIN_URL`` (superuser of a database migrated by apps/api). FAKE key and
fictional tokens only.
"""

from __future__ import annotations

import base64
import os
import secrets
import threading
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit, urlunsplit

import pytest

pytestmark = pytest.mark.integration

ADMIN_URL = os.environ.get("PAINEL_TEST_ADMIN_URL")
if not ADMIN_URL:
    pytest.skip("PAINEL_TEST_ADMIN_URL is not set", allow_module_level=True)

psycopg = pytest.importorskip("psycopg")

from pipeline.conta_azul.auth import TokenSet  # noqa: E402
from pipeline.conta_azul.postgres_store import PostgresTokenStore  # noqa: E402
from pipeline.conta_azul.token_crypto import TokenCryptoError  # noqa: E402

LOGIN_ROLE = "trs_job_tokens_it"
FAKE_KEY = base64.b64encode(bytes(range(32, 64))).decode()


def _with_user(url: str, user: str, password: str) -> str:
    parts = urlsplit(url)
    netloc = f"{user}:{password}@{parts.hostname or 'localhost'}"
    netloc += f":{parts.port}" if parts.port else ""
    return urlunsplit(parts._replace(netloc=netloc))


@pytest.fixture(scope="module")
def admin():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        yield conn


@pytest.fixture(scope="module")
def job_dsn(admin):
    password = secrets.token_hex(24)
    with admin.cursor() as cur:
        cur.execute("select 1 from pg_catalog.pg_roles where rolname = %s", (LOGIN_ROLE,))
        if cur.fetchone() is None:
            cur.execute(f"create role {LOGIN_ROLE} login in role trs_job")
        cur.execute(f"alter role {LOGIN_ROLE} password '{password}'")
    return _with_user(ADMIN_URL, LOGIN_ROLE, password)


@pytest.fixture(autouse=True)
def fake_key(monkeypatch):
    monkeypatch.setenv("CONTA_AZUL_TOKEN_KEY", FAKE_KEY)
    monkeypatch.delenv("CONTA_AZUL_TOKEN_KEY_VERSION", raising=False)


def _office(admin) -> str:
    with admin.cursor() as cur:
        cur.execute(
            "insert into auth_organizations (name, slug) values (%s, %s) returning id",
            ("Escritório Token", f"office-{uuid.uuid4()}"),
        )
        office_id = str(cur.fetchone()[0])
        cur.execute(
            "insert into conta_azul_connections (office_id, status) values (%s, 'connected')",
            (office_id,),
        )
    return office_id


def _tokens(refresh: str, minutes: int) -> TokenSet:
    expires = datetime.now(UTC).replace(microsecond=0) + timedelta(minutes=minutes)
    access = f"fake-access-{refresh}"
    return TokenSet(access_token=access, refresh_token=refresh, expires_at=expires)


def test_save_then_load_round_trips_encrypted(admin, job_dsn):
    office = _office(admin)
    store = PostgresTokenStore(job_dsn)
    assert store.load(office) is None

    saved = _tokens("fake-refresh-1", minutes=60)
    store.save(office, saved)
    assert store.load(office) == saved

    with admin.cursor() as cur:
        cur.execute(
            "select token_ciphertext, token_key_version from conta_azul_connections"
            " where office_id = %s",
            (office,),
        )
        ciphertext, version = cur.fetchone()
    assert version == 1
    assert "fake-refresh-1" not in ciphertext


def test_other_office_cannot_read_the_row(admin, job_dsn):
    office_a, office_b = _office(admin), _office(admin)
    store = PostgresTokenStore(job_dsn)
    store.save(office_a, _tokens("fake-refresh-a", minutes=60))
    with admin.cursor() as cur:  # copy A's envelope onto B's row
        cur.execute(
            "update conta_azul_connections set (token_ciphertext, token_key_version,"
            " token_expires_at) = (select token_ciphertext, token_key_version, token_expires_at"
            " from conta_azul_connections where office_id = %s) where office_id = %s",
            (office_a, office_b),
        )
    with pytest.raises(TokenCryptoError, match="failed authentication"):
        store.load(office_b)


def test_expiring_token_keeps_the_row_locked_until_save(admin, job_dsn):
    office = _office(admin)
    first = PostgresTokenStore(job_dsn)
    first.save(office, _tokens("fake-refresh-old", minutes=1))
    assert first.load(office) is not None  # within the refresh margin: lock held

    second_loaded = threading.Event()
    result: list[TokenSet | None] = []

    def other_run() -> None:
        result.append(PostgresTokenStore(job_dsn).load(office))
        second_loaded.set()

    thread = threading.Thread(target=other_run)
    thread.start()
    assert not second_loaded.wait(timeout=1.0)  # blocked on FOR UPDATE

    rotated = _tokens("fake-refresh-new", minutes=60)
    first.save(office, rotated)
    thread.join(timeout=10)
    assert second_loaded.is_set()
    assert result == [rotated]  # the waiting run sees the rotated token


def test_release_drops_the_lock(admin, job_dsn):
    office = _office(admin)
    store = PostgresTokenStore(job_dsn)
    store.save(office, _tokens("fake-refresh-x", minutes=1))
    store.load(office)
    store.release(office)
    other = PostgresTokenStore(job_dsn)
    assert other.load(office) is not None
    other.release(office)
