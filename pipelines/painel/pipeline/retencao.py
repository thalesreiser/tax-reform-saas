"""Purge an office's old dashboard refresh runs (90-day retention).

Usage: ``python -m pipeline.retencao --office-id <uuid> [--dias 90]``

Deletes the office's ``dashboard_refresh_runs`` created more than ``dias`` days ago, except any
run still referenced by a mart row (``dashboard_*.refresh_run_id``): those back what the dashboard
shows. Runs as ``trs_job`` with ``app.office_id`` bound, like the loader, so row-level security
limits it to that office. Meant for the daily job, once per office. The connection string comes
from ``PAINEL_DATABASE_URL``, read at call time and never logged.
"""

from __future__ import annotations

import argparse
import os
import uuid
from typing import Any

from pipeline.carregar import ENV_DSN, JOB_ROLE, MARTS

DIAS_RETENCAO = 90


def delete_sql() -> str:
    referenced = " ".join(
        f"and not exists (select 1 from {mart.table} m where m.refresh_run_id = r.id)"
        for mart in MARTS
    )
    return (
        "delete from dashboard_refresh_runs r "
        "where r.created_at < now() - make_interval(days => %s) "
        f"{referenced}"
    )


def expurgar(conn: Any, office_id: uuid.UUID, dias: int = DIAS_RETENCAO) -> int:
    """Delete the office's unreferenced runs older than ``dias`` days; returns how many."""
    if dias < 1:
        raise ValueError("dias must be at least 1")
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("select pg_catalog.set_config('app.office_id', %s, true)", (str(office_id),))
        cur.execute(f"set local role {JOB_ROLE}")
        cur.execute(delete_sql(), (dias,))
        return cur.rowcount


def executar(office_id: uuid.UUID, dias: int = DIAS_RETENCAO) -> int:
    import psycopg

    dsn = os.environ.get(ENV_DSN)
    if not dsn:
        raise RuntimeError(f"{ENV_DSN} is not set")
    with psycopg.connect(dsn) as conn:
        return expurgar(conn, office_id, dias)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Expurga execuções antigas do painel.")
    parser.add_argument("--office-id", required=True, type=uuid.UUID)
    parser.add_argument("--dias", type=int, default=DIAS_RETENCAO, help="retenção em dias")
    args = parser.parse_args(argv)
    removidas = executar(args.office_id, args.dias)
    print(f"refresh runs removed: {removidas}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
