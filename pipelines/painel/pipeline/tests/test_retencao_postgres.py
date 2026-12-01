"""Run retention against a migrated Postgres, as a member of ``trs_job`` (CI: painel-pipeline job).

Needs ``PAINEL_TEST_ADMIN_URL`` (superuser of a database migrated by apps/api) and
``PAINEL_DEMO_DUCKDB`` (the fictional demo after ``dbt build``). Fictional data only.
"""

from __future__ import annotations

import os
import secrets
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pytest

from pipeline import carregar, retencao

pytestmark = pytest.mark.integration

ADMIN_URL = os.environ.get("PAINEL_TEST_ADMIN_URL")
DEMO_DB = os.environ.get("PAINEL_DEMO_DUCKDB")
JOB_LOGIN_ROLE = "trs_job_painel_it"

if not ADMIN_URL or not DEMO_DB:
    pytest.skip("PAINEL_TEST_ADMIN_URL and PAINEL_DEMO_DUCKDB are not set", allow_module_level=True)

psycopg = pytest.importorskip("psycopg")


def _with_user(url: str, user: str, password: str) -> str:
    parts = urlsplit(url)
    host = parts.hostname or "localhost"
    netloc = f"{user}:{password}@{host}" + (f":{parts.port}" if parts.port else "")
    return urlunsplit(parts._replace(netloc=netloc))


def _office(cur, name: str) -> uuid.UUID:
    cur.execute(
        "insert into auth_organizations (name, slug) values (%s, %s) returning id",
        (name, f"office-{uuid.uuid4()}"),
    )
    return cur.fetchone()[0]


def _client(cur, office_id: uuid.UUID, cnpj: str) -> uuid.UUID:
    cur.execute(
        "insert into clients (office_id, cnpj, legal_name) values (%s, %s, %s) returning id",
        (office_id, cnpj, f"Cliente Fictício {cnpj[-2:]}"),
    )
    return cur.fetchone()[0]


@pytest.fixture(scope="module")
def admin():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        yield conn


@pytest.fixture(scope="module")
def ambiente(admin):
    password = secrets.token_hex(24)
    with admin.cursor() as cur:
        cur.execute("select 1 from pg_catalog.pg_roles where rolname = %s", (JOB_LOGIN_ROLE,))
        if cur.fetchone() is None:
            cur.execute(f"create role {JOB_LOGIN_ROLE} login in role trs_job")
        cur.execute(f"alter role {JOB_LOGIN_ROLE} password '{password}'")
        office_a = _office(cur, "Escritório Retenção A")
        office_b = _office(cur, "Escritório Retenção B")
        client_a = _client(cur, office_a, "TEST0000000401")
        client_b = _client(cur, office_b, "TEST0000000402")
    previous = os.environ.get(carregar.ENV_DSN)
    os.environ[carregar.ENV_DSN] = _with_user(ADMIN_URL, JOB_LOGIN_ROLE, password)
    yield {"office_a": office_a, "office_b": office_b, "client_a": client_a, "client_b": client_b}
    if previous is None:
        os.environ.pop(carregar.ENV_DSN, None)
    else:
        os.environ[carregar.ENV_DSN] = previous


def _run(admin, office_id, client_id, dias_atras: int, status: str = "failed") -> uuid.UUID:
    with admin.cursor() as cur:
        cur.execute(
            "insert into dashboard_refresh_runs (office_id, client_id, source, status, created_at) "
            "values (%s, %s, 'upload', %s, now() - make_interval(days => %s)) returning id",
            (office_id, client_id, status, dias_atras),
        )
        return cur.fetchone()[0]


def _exists(admin, run_id: uuid.UUID) -> bool:
    with admin.cursor() as cur:
        cur.execute("select 1 from dashboard_refresh_runs where id = %s", (run_id,))
        return cur.fetchone() is not None


def test_purges_only_old_unreferenced_runs_of_the_bound_office(admin, ambiente):
    office_a, client_a = ambiente["office_a"], ambiente["client_a"]
    referenced = carregar.carregar(Path(DEMO_DB), office_a, client_a)
    with admin.cursor() as cur:
        cur.execute(
            "update dashboard_refresh_runs set created_at = now() - interval '200 days' "
            "where id = %s",
            (referenced,),
        )
    old = _run(admin, office_a, client_a, 91, status="succeeded")
    old_failed = _run(admin, office_a, client_a, 120)
    recent = _run(admin, office_a, client_a, 89)
    other_office = _run(admin, ambiente["office_b"], ambiente["client_b"], 300)

    assert retencao.executar(office_a) == 2

    assert not _exists(admin, old)
    assert not _exists(admin, old_failed)
    assert _exists(admin, referenced)
    assert _exists(admin, recent)
    assert _exists(admin, other_office)


def test_second_purge_is_a_no_op(admin, ambiente):
    assert retencao.executar(ambiente["office_a"]) == 0


def test_without_office_binding_nothing_is_deleted(admin, ambiente):
    # Row-level security: with app.office_id unset the job sees no rows at all.
    run_id = _run(admin, ambiente["office_b"], ambiente["client_b"], 400)
    with (
        psycopg.connect(os.environ[carregar.ENV_DSN]) as conn,
        conn.transaction(),
        conn.cursor() as cur,
    ):
        cur.execute(retencao.delete_sql(), (retencao.DIAS_RETENCAO,))
        assert cur.rowcount == 0
    assert _exists(admin, run_id)
