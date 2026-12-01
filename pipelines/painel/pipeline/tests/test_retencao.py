from __future__ import annotations

import uuid

import pytest

from pipeline import carregar, retencao


def test_delete_keeps_runs_referenced_by_every_mart():
    sql = retencao.delete_sql()
    for mart in carregar.MARTS:
        assert f"not exists (select 1 from {mart.table} m where m.refresh_run_id = r.id)" in sql
    assert sql.startswith("delete from dashboard_refresh_runs r ")


def test_rejects_non_positive_retention():
    with pytest.raises(ValueError):
        retencao.expurgar(object(), uuid.uuid4(), 0)


def test_requires_the_database_url(monkeypatch):
    monkeypatch.delenv(carregar.ENV_DSN, raising=False)
    pytest.importorskip("psycopg")
    with pytest.raises(RuntimeError):
        retencao.executar(uuid.uuid4())
