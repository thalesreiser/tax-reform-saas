"""Load the financeiro marts of one run from DuckDB into the dashboard_* tables (ADR 010).

Usage: ``python -m pipeline.carregar --db dados/<id>.duckdb --office-id <uuid> --client-id <uuid>``

Everything happens in ONE Postgres transaction: bind the office (``app.office_id``, as
``withOffice()`` in apps/api does), switch to the ``trs_job`` role, insert a
``dashboard_refresh_runs`` row, delete the client's previous mart rows, insert the new ones with
the run id and mark the run ``succeeded``. Any error rolls the whole transaction back, so the
previous load stays visible. The connection string comes from ``PAINEL_DATABASE_URL``, read at
call time and never logged.
"""

from __future__ import annotations

import argparse
import os
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import duckdb

ENV_DSN = "PAINEL_DATABASE_URL"
JOB_ROLE = "trs_job"


@dataclass(frozen=True)
class Mart:
    table: str
    columns: tuple[str, ...]
    query: str


MARTS: tuple[Mart, ...] = (
    Mart(
        "dashboard_monthly_results",
        ("dt_inicio_mes", "vl_receita", "vl_despesa", "vl_resultado"),
        "select dt_inicio_mes, vl_receita, vl_despesa, vl_resultado "
        "from fct_resultado_mensal order by dt_inicio_mes",
    ),
    Mart(
        "dashboard_daily_cash_flow",
        (
            "dt_data",
            "vl_entrada_realizada",
            "vl_saida_realizada",
            "vl_saldo_realizado",
            "vl_entrada_prevista",
            "vl_saida_prevista",
            "vl_saldo_previsto",
        ),
        "select dt_data, vl_entrada_realizada, vl_saida_realizada, vl_saldo_realizado, "
        "vl_entrada_prevista, vl_saida_prevista, vl_saldo_previsto "
        "from fct_fluxo_caixa_diario order by dt_data",
    ),
    Mart(
        "dashboard_overdue_entries",
        (
            "id_lancamento",
            "tp_lancamento",
            "nm_categoria",
            "nm_conta",
            "nm_contraparte",
            "dt_vencimento",
            "vl_lancamento",
            "nr_dias_atraso",
        ),
        "select v.id_lancamento, v.tp_lancamento, c.nm_categoria, a.nm_conta, v.nm_contraparte, "
        "v.dt_vencimento, v.vl_lancamento, v.nr_dias_atraso "
        "from fct_lancamento_vencido as v "
        "left join dim_categoria as c on c.id_categoria = v.id_categoria "
        "left join dim_conta as a on a.id_conta = v.id_conta "
        "order by v.id_lancamento",
    ),
    # Every category per month and type, ranked by amount (1 = largest); the page picks its top N.
    Mart(
        "dashboard_category_totals",
        ("dt_inicio_mes", "tp_lancamento", "nm_categoria", "vl_total", "nr_posicao"),
        """
        with base as (
            select d.dt_inicio_mes, l.tp_lancamento, c.nm_categoria,
                sum(l.vl_lancamento) as vl_total
            from fct_lancamento as l
            inner join dim_data as d on d.dt_data = l.dt_resultado
            inner join dim_categoria as c on c.id_categoria = l.id_categoria
            group by d.dt_inicio_mes, l.tp_lancamento, c.nm_categoria
        )
        select dt_inicio_mes, tp_lancamento, nm_categoria, vl_total,
            cast(row_number() over (
                partition by dt_inicio_mes, tp_lancamento order by vl_total desc, nm_categoria
            ) as integer) as nr_posicao
        from base
        order by dt_inicio_mes, tp_lancamento, nr_posicao
        """,
    ),
    # Current balance total (INT-01.4); no row when the source sends no balances.
    Mart(
        "dashboard_cash_balances",
        ("dt_saldo", "vl_saldo", "nr_contas"),
        "select dt_saldo, vl_saldo, nr_contas from fct_saldo_atual",
    ),
)


def ler_marts(con: duckdb.DuckDBPyConnection) -> dict[str, list[tuple[Any, ...]]]:
    """Rows of each dashboard table, in its column order, read from the marts."""
    return {mart.table: con.execute(mart.query).fetchall() for mart in MARTS}


def mapear_linhas(
    mart: Mart,
    rows: Sequence[Sequence[Any]],
    office_id: uuid.UUID,
    client_id: uuid.UUID,
    run_id: uuid.UUID,
) -> list[tuple[Any, ...]]:
    """Prefix each mart row with the tenant keys and the run id."""
    mapped = []
    for row in rows:
        if len(row) != len(mart.columns):
            raise ValueError(f"{mart.table}: expected {len(mart.columns)} columns, got {len(row)}")
        mapped.append((office_id, client_id, run_id, *row))
    return mapped


def insert_sql(mart: Mart) -> str:
    columns = ("office_id", "client_id", "refresh_run_id", *mart.columns)
    names = ", ".join(columns)
    params = ", ".join(["%s"] * len(columns))
    return f"insert into {mart.table} ({names}) values ({params})"


def gravar(
    conn: Any,
    dados: dict[str, list[tuple[Any, ...]]],
    office_id: uuid.UUID,
    client_id: uuid.UUID,
    *,
    source: str,
    reference_date: date | None,
    regime: str | None,
    upload_id: uuid.UUID | None = None,
) -> uuid.UUID:
    """Replace the client's marts in one transaction on a psycopg connection; returns the run id.

    With ``upload_id`` the run points at that upload, marked ``processed`` in the same transaction.
    """
    run_id = uuid.uuid4()
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("select pg_catalog.set_config('app.office_id', %s, true)", (str(office_id),))
        cur.execute(f"set local role {JOB_ROLE}")
        cur.execute(
            "insert into dashboard_refresh_runs "
            "(id, office_id, client_id, source, upload_id, status, reference_date, regime,"
            " started_at) values (%s, %s, %s, %s, %s, 'running', %s, %s, now())",
            (run_id, office_id, client_id, source, upload_id, reference_date, regime),
        )
        for mart in MARTS:
            cur.execute(f"delete from {mart.table} where client_id = %s", (client_id,))
        for mart in MARTS:
            linhas = mapear_linhas(mart, dados[mart.table], office_id, client_id, run_id)
            if linhas:
                cur.executemany(insert_sql(mart), linhas)
        cur.execute(
            "update dashboard_refresh_runs set status = 'succeeded', finished_at = now() "
            "where id = %s",
            (run_id,),
        )
        if upload_id is not None:
            cur.execute(
                "update dashboard_uploads set status = 'processed' where id = %s", (upload_id,)
            )
            if cur.rowcount != 1:
                raise RuntimeError(f"upload {upload_id} not found for this office")
    return run_id


def carregar(
    db: Path,
    office_id: uuid.UUID,
    client_id: uuid.UUID,
    *,
    source: str = "upload",
    reference_date: date | None = None,
    regime: str | None = None,
) -> uuid.UUID:
    import psycopg

    dsn = os.environ.get(ENV_DSN)
    if not dsn:
        raise RuntimeError(f"{ENV_DSN} is not set")
    with duckdb.connect(str(db), read_only=True) as con:
        dados = ler_marts(con)
    with psycopg.connect(dsn) as conn:
        return gravar(
            conn,
            dados,
            office_id,
            client_id,
            source=source,
            reference_date=reference_date,
            regime=regime,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Carrega os marts financeiros no Postgres.")
    parser.add_argument("--db", required=True, type=Path, help="arquivo DuckDB da execução")
    parser.add_argument("--office-id", required=True, type=uuid.UUID)
    parser.add_argument("--client-id", required=True, type=uuid.UUID)
    parser.add_argument("--source", choices=["upload", "conta_azul"], default="upload")
    parser.add_argument("--dt-referencia", type=date.fromisoformat, default=None)
    parser.add_argument("--regime", choices=["caixa", "competencia"], default=None)
    args = parser.parse_args(argv)
    run_id = carregar(
        args.db,
        args.office_id,
        args.client_id,
        source=args.source,
        reference_date=args.dt_referencia,
        regime=args.regime,
    )
    print(f"refresh run {run_id}: succeeded")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
