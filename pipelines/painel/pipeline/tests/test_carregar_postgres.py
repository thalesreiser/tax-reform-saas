"""The loader against a migrated Postgres, as a member of ``trs_job`` (CI: painel-pipeline job).

Needs ``PAINEL_TEST_ADMIN_URL`` (superuser of a database migrated by apps/api) and
``PAINEL_DEMO_DUCKDB`` (the fictional demo after ``dbt build``). Fictional data only.
"""

from __future__ import annotations

import os
import secrets
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pytest

from pipeline import carregar

pytestmark = pytest.mark.integration

ADMIN_URL = os.environ.get("PAINEL_TEST_ADMIN_URL")
DEMO_DB = os.environ.get("PAINEL_DEMO_DUCKDB")
JOB_LOGIN_ROLE = "trs_job_painel_it"
TABLES = [mart.table for mart in carregar.MARTS]

if not ADMIN_URL or not DEMO_DB:
    pytest.skip("PAINEL_TEST_ADMIN_URL and PAINEL_DEMO_DUCKDB are not set", allow_module_level=True)

psycopg = pytest.importorskip("psycopg")


def _with_user(url: str, user: str, password: str) -> str:
    parts = urlsplit(url)
    host = parts.hostname or "localhost"
    netloc = f"{user}:{password}@{host}" + (f":{parts.port}" if parts.port else "")
    return urlunsplit(parts._replace(netloc=netloc))


def _office(cur, name: str) -> uuid.UUID:
    # As better-auth does: the organization row; the trigger of 0003_auth_rls.sql adds the office.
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
    """Two offices with one client each; PAINEL_DATABASE_URL points at a trs_job login user."""
    password = secrets.token_hex(24)
    with admin.cursor() as cur:
        cur.execute("select 1 from pg_catalog.pg_roles where rolname = %s", (JOB_LOGIN_ROLE,))
        if cur.fetchone() is None:
            cur.execute(f"create role {JOB_LOGIN_ROLE} login in role trs_job")
        cur.execute(f"alter role {JOB_LOGIN_ROLE} password '{password}'")
        office_a = _office(cur, "Escritório Carga A")
        office_b = _office(cur, "Escritório Carga B")
        client_a = _client(cur, office_a, "TEST0000000301")
        client_b = _client(cur, office_b, "TEST0000000302")
    previous = os.environ.get(carregar.ENV_DSN)
    os.environ[carregar.ENV_DSN] = _with_user(ADMIN_URL, JOB_LOGIN_ROLE, password)
    yield {"office_a": office_a, "office_b": office_b, "client_a": client_a, "client_b": client_b}
    if previous is None:
        os.environ.pop(carregar.ENV_DSN, None)
    else:
        os.environ[carregar.ENV_DSN] = previous


def _counts(admin, client_id: uuid.UUID) -> dict[str, int]:
    """Rows per dashboard table for one client, seen as superuser (no row-level security)."""
    with admin.cursor() as cur:
        result = {}
        for table in TABLES:
            cur.execute(f"select count(*) from {table} where client_id = %s", (client_id,))
            result[table] = cur.fetchone()[0]
        return result


def _run_ids(admin, client_id: uuid.UUID) -> set[uuid.UUID]:
    with admin.cursor() as cur:
        ids = set()
        for table in TABLES:
            cur.execute(
                f"select distinct refresh_run_id from {table} where client_id = %s", (client_id,)
            )
            ids.update(row[0] for row in cur.fetchall())
        return ids


def test_load_lands_for_the_bound_office_only(admin, ambiente):
    run_id = carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])

    counts = _counts(admin, ambiente["client_a"])
    assert counts["dashboard_monthly_results"] > 0
    assert counts["dashboard_daily_cash_flow"] > 0
    assert counts["dashboard_category_totals"] > 0
    assert _run_ids(admin, ambiente["client_a"]) == {run_id}
    with admin.cursor() as cur:
        for table in TABLES:
            cur.execute(
                f"select count(*) from {table} where office_id <> %s or client_id <> %s",
                (ambiente["office_a"], ambiente["client_a"]),
            )
            assert cur.fetchone()[0] == 0, table
        cur.execute("select status from dashboard_refresh_runs where id = %s", (run_id,))
        assert cur.fetchone()[0] == "succeeded"


def test_job_cannot_load_a_client_of_another_office(admin, ambiente):
    # Bound to office A, rows for office B's client break the (office_id, client_id) foreign key;
    # writing office B's rows outright is refused by row-level security (dashboard-rls.test.ts).
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_b"])
    assert sum(_counts(admin, ambiente["client_b"]).values()) == 0


def test_second_load_replaces_the_first(admin, ambiente):
    first = carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])
    before = _counts(admin, ambiente["client_a"])
    second = carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])

    assert second != first
    assert _counts(admin, ambiente["client_a"]) == before
    assert _run_ids(admin, ambiente["client_a"]) == {second}


def test_error_rolls_back_and_keeps_the_previous_load(admin, ambiente, monkeypatch):
    previous = carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])
    before = _counts(admin, ambiente["client_a"])
    ler_marts = carregar.ler_marts

    def quebrado(con):
        # The last mart gets a malformed row, so the failure comes after the deletes.
        dados = ler_marts(con)
        dados[TABLES[-1]] = [*dados[TABLES[-1]], ("linha", "inválida")]
        return dados

    monkeypatch.setattr(carregar, "ler_marts", quebrado)
    with pytest.raises(ValueError):
        carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])

    assert _counts(admin, ambiente["client_a"]) == before
    assert _run_ids(admin, ambiente["client_a"]) == {previous}
    with admin.cursor() as cur:
        cur.execute(
            "select count(*) from dashboard_refresh_runs "
            "where client_id = %s and status <> 'succeeded'",
            (ambiente["client_a"],),
        )
        assert cur.fetchone()[0] == 0


def test_balance_lands_with_the_run(admin, ambiente, monkeypatch):
    ler_marts = carregar.ler_marts

    def com_saldo(con):
        dados = ler_marts(con)
        dados["dashboard_cash_balances"] = [(date(2026, 11, 20), Decimal("-1234.56"), 2)]
        return dados

    monkeypatch.setattr(carregar, "ler_marts", com_saldo)
    run_id = carregar.carregar(Path(DEMO_DB), ambiente["office_a"], ambiente["client_a"])
    with admin.cursor() as cur:
        cur.execute(
            "select refresh_run_id, dt_saldo, vl_saldo, nr_contas from dashboard_cash_balances "
            "where client_id = %s",
            (ambiente["client_a"],),
        )
        assert cur.fetchall() == [(run_id, date(2026, 11, 20), Decimal("-1234.56"), 2)]
