"""Office listing and raw-file retention against a migrated Postgres, as ``trs_job``.

Needs ``PAINEL_TEST_ADMIN_URL`` (superuser of a database migrated by apps/api). Fictional data.
"""

from __future__ import annotations

import os
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit, urlunsplit

import pytest

pytestmark = pytest.mark.integration

ADMIN_URL = os.environ.get("PAINEL_TEST_ADMIN_URL")
if not ADMIN_URL:
    pytest.skip("PAINEL_TEST_ADMIN_URL is not set", allow_module_level=True)

psycopg = pytest.importorskip("psycopg")

from pipeline.storage import office_bucket  # noqa: E402
from pipeline.uploads import expirar_uploads, listar_escritorios  # noqa: E402

LOGIN_ROLE = "trs_job_uploads_it"
MAPPING = '{"tipo": "contaazul", "kpis_ativos": ["receita"]}'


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
def job(admin):
    password = secrets.token_hex(24)
    with admin.cursor() as cur:
        cur.execute("select 1 from pg_catalog.pg_roles where rolname = %s", (LOGIN_ROLE,))
        if cur.fetchone() is None:
            cur.execute(f"create role {LOGIN_ROLE} login in role trs_job")
        cur.execute(f"alter role {LOGIN_ROLE} password '{password}'")
    with psycopg.connect(_with_user(ADMIN_URL, LOGIN_ROLE, password)) as conn:
        yield conn


def _office_with_client(admin, mapped: bool) -> tuple[uuid.UUID, uuid.UUID]:
    with admin.cursor() as cur:
        cur.execute(
            "insert into auth_organizations (name, slug) values (%s, %s) returning id",
            ("Escritório Job", f"office-{uuid.uuid4()}"),
        )
        office = cur.fetchone()[0]
        cur.execute(
            "insert into clients (office_id, cnpj, legal_name) values (%s, %s, %s) returning id",
            (office, f"TEST{secrets.randbelow(10**10):010d}", "Cliente Fictício Job"),
        )
        client = cur.fetchone()[0]
        if mapped:
            cur.execute(
                "insert into dashboard_client_mappings (client_id, office_id, config)"
                " values (%s, %s, %s)",
                (client, office, MAPPING),
            )
    return office, client


def _upload(admin, office, client, days_left: int, status: str = "processed") -> str:
    upload = uuid.uuid4()
    path = f"{client}/{upload}.csv"
    with admin.cursor() as cur:
        cur.execute(
            "insert into dashboard_uploads (id, office_id, client_id, storage_path,"
            " original_filename, size_bytes, status, retain_until)"
            " values (%s, %s, %s, %s, 'lancamentos.csv', 10, %s, %s)",
            (upload, office, client, path, status, datetime.now(UTC) + timedelta(days=days_left)),
        )
    return path


def test_lists_only_offices_with_a_mapping(admin, job):
    mapped, _ = _office_with_client(admin, mapped=True)
    unmapped, _ = _office_with_client(admin, mapped=False)
    offices = listar_escritorios(job)
    assert mapped in offices
    assert unmapped not in offices


def test_job_cannot_read_mappings_without_an_office(admin, job):
    _office_with_client(admin, mapped=True)
    with job.transaction(), job.cursor() as cur:
        cur.execute("set local role trs_job")
        cur.execute("select count(*) from dashboard_client_mappings")
        assert cur.fetchone()[0] == 0


def test_expiry_removes_due_files_of_the_bound_office_only(admin, job, fake_storage):
    office_a, client_a = _office_with_client(admin, mapped=True)
    office_b, client_b = _office_with_client(admin, mapped=True)
    due = _upload(admin, office_a, client_a, days_left=-1)
    kept = _upload(admin, office_a, client_a, days_left=30, status="pending")
    other = _upload(admin, office_b, client_b, days_left=-1)
    fake_storage.objects[office_bucket(str(office_a))] = {due: b"x", kept: b"y"}

    assert expirar_uploads(job, fake_storage, office_a) == 1

    assert fake_storage.objects[office_bucket(str(office_a))] == {kept: b"y"}
    with admin.cursor() as cur:
        cur.execute(
            "select storage_path, status from dashboard_uploads where office_id in (%s, %s)",
            (office_a, office_b),
        )
        statuses = dict(cur.fetchall())
    assert statuses == {due: "expired", kept: "pending", other: "processed"}


def test_expiry_keeps_rows_when_the_bucket_is_missing(admin, job, fake_storage):
    office, client = _office_with_client(admin, mapped=True)
    path = _upload(admin, office, client, days_left=-1)
    with pytest.raises(Exception, match="bucket"):
        expirar_uploads(job, fake_storage, office)
    with admin.cursor() as cur:
        cur.execute("select status from dashboard_uploads where storage_path = %s", (path,))
        assert cur.fetchone()[0] == "processed"
