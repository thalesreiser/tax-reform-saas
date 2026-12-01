"""The daily job against a migrated Postgres, as ``trs_job``, with a fake Storage.

Needs ``PAINEL_TEST_ADMIN_URL`` and ``PAINEL_DEMO_DUCKDB`` (the fictional demo after ``dbt
build``): the fake dbt copies the demo marts into the run's DuckDB. Fictional data only.
"""

from __future__ import annotations

import json
import os
import secrets
import shutil
import uuid
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlsplit, urlunsplit

import pytest

pytestmark = pytest.mark.integration

ADMIN_URL = os.environ.get("PAINEL_TEST_ADMIN_URL")
DEMO_DB = os.environ.get("PAINEL_DEMO_DUCKDB")
if not ADMIN_URL or not DEMO_DB:
    pytest.skip("PAINEL_TEST_ADMIN_URL and PAINEL_DEMO_DUCKDB are not set", allow_module_level=True)

psycopg = pytest.importorskip("psycopg")

from pipeline.job import Banco, Job  # noqa: E402
from pipeline.storage import office_bucket  # noqa: E402

LOGIN_ROLE = "trs_job_daily_it"
HOJE = date(2026, 12, 1)
MAPPING = {
    "tipo": "csv",
    "separador": ";",
    "kpis_ativos": ["receita"],
    "mapeamento_colunas": {
        "dt_vencimento": "Vencimento",
        "vl_lancamento": "Valor",
        "tp_lancamento": "Tipo",
        "nm_categoria": "Categoria",
    },
}
CSV = b"Vencimento;Valor;Tipo;Categoria\n05/11/2026;1.500,00;RECEITA;Vendas\n"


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
def job_conn(admin):
    password = secrets.token_hex(24)
    with admin.cursor() as cur:
        cur.execute("select 1 from pg_catalog.pg_roles where rolname = %s", (LOGIN_ROLE,))
        if cur.fetchone() is None:
            cur.execute(f"create role {LOGIN_ROLE} login in role trs_job")
        cur.execute(f"alter role {LOGIN_ROLE} password '{password}'")
    with psycopg.connect(_with_user(ADMIN_URL, LOGIN_ROLE, password)) as conn:
        yield conn


@pytest.fixture
def escritorio(admin, fake_storage):
    """An office with one mapped client and one pending upload in its (fake) bucket."""
    with admin.cursor() as cur:
        cur.execute(
            "insert into auth_organizations (name, slug) values (%s, %s) returning id",
            ("Escritório Diário", f"office-{uuid.uuid4()}"),
        )
        office = cur.fetchone()[0]
        cur.execute(
            "insert into clients (office_id, cnpj, legal_name) values (%s, %s, %s) returning id",
            (office, f"TEST{secrets.randbelow(10**10):010d}", "Cliente Fictício Diário"),
        )
        client = cur.fetchone()[0]
        cur.execute(
            "insert into dashboard_client_mappings (client_id, office_id, config)"
            " values (%s, %s, %s)",
            (client, office, json.dumps(MAPPING)),
        )
        upload = uuid.uuid4()
        path = f"{client}/{upload}.csv"
        cur.execute(
            "insert into dashboard_uploads (id, office_id, client_id, storage_path,"
            " original_filename, size_bytes, retain_until)"
            " values (%s, %s, %s, %s, 'lancamentos.csv', %s, %s)",
            (upload, office, client, path, len(CSV), datetime.now(UTC) + timedelta(days=90)),
        )
    fake_storage.objects[office_bucket(str(office))] = {path: CSV}
    return {"office": office, "client": client, "upload": upload}


def _dbt_demo(db, trabalho, regime, hoje):
    shutil.copyfile(DEMO_DB, db)


def _dbt_quebrado(db, trabalho, regime, hoje):
    raise RuntimeError("dbt build failed (exit 1)")


def _run(admin, upload):
    with admin.cursor() as cur:
        cur.execute(
            "select r.status, r.source, r.error, u.status from dashboard_refresh_runs r"
            " join dashboard_uploads u on u.id = r.upload_id where r.upload_id = %s",
            (upload,),
        )
        return cur.fetchall()


def test_pending_upload_is_loaded_and_marked_processed(admin, job_conn, fake_storage, escritorio):
    job = Job(Banco(job_conn), fake_storage, HOJE, dbt=_dbt_demo, log=lambda _: None)
    job.executar()

    assert _run(admin, escritorio["upload"]) == [("succeeded", "upload", None, "processed")]
    with admin.cursor() as cur:
        cur.execute(
            "select count(*) from dashboard_monthly_results where client_id = %s",
            (escritorio["client"],),
        )
        assert cur.fetchone()[0] > 0


def test_failed_run_is_recorded_after_the_rollback(admin, job_conn, fake_storage, escritorio):
    job = Job(Banco(job_conn), fake_storage, HOJE, dbt=_dbt_quebrado, log=lambda _: None)
    relatorio = job.executar()

    assert relatorio.falha >= 1
    [(status, source, error, upload_status)] = _run(admin, escritorio["upload"])
    assert (status, source, upload_status) == ("failed", "upload", "failed")
    assert error == "RuntimeError: dbt build failed (exit 1)"
    with admin.cursor() as cur:
        cur.execute(
            "select count(*) from dashboard_monthly_results where client_id = %s",
            (escritorio["client"],),
        )
        assert cur.fetchone()[0] == 0
