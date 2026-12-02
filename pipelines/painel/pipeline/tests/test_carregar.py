import uuid
from datetime import date
from decimal import Decimal

import duckdb
import pytest

from pipeline import carregar

OFFICE = uuid.UUID("00000000-0000-4000-8000-000000000001")
CLIENT = uuid.UUID("00000000-0000-4000-8000-000000000002")


@pytest.fixture
def con():
    c = duckdb.connect()
    c.execute(
        """
        create table fct_resultado_mensal as select date '2026-01-01' as dt_inicio_mes,
            100.00::decimal(18, 2) as vl_receita, 40.00::decimal(18, 2) as vl_despesa,
            60.00::decimal(18, 2) as vl_resultado;
        create table fct_fluxo_caixa_diario as select date '2026-01-05' as dt_data,
            100.00::decimal(18, 2) as vl_entrada_realizada,
            0::decimal(18, 2) as vl_saida_realizada,
            100.00::decimal(18, 2) as vl_saldo_realizado, 0::decimal(18, 2) as vl_entrada_prevista,
            0::decimal(18, 2) as vl_saida_prevista, 0::decimal(18, 2) as vl_saldo_previsto;
        create table dim_categoria (
            id_categoria varchar, nm_categoria varchar, tp_lancamento varchar
        );
        insert into dim_categoria values ('c1', 'Vendas', 'RECEITA'), ('c2', 'Serviços', 'RECEITA'),
            ('c3', 'Aluguel', 'DESPESA');
        create table dim_conta (id_conta varchar, nm_conta varchar);
        insert into dim_conta values ('a1', 'Banco Exemplo');
        create table fct_lancamento_vencido as select 'L9' as id_lancamento, 'c3' as id_categoria,
            'a1' as id_conta, 'DESPESA' as tp_lancamento, date '2026-01-10' as dt_vencimento,
            'Fornecedor Fictício' as nm_contraparte, 40.00::decimal(18, 2) as vl_lancamento,
            5 as nr_dias_atraso;
        create table dim_data as select date '2026-01-05' as dt_data,
            date '2026-01-01' as dt_inicio_mes;
        create table fct_lancamento (id_categoria varchar, tp_lancamento varchar,
            dt_resultado date, vl_lancamento decimal(18, 2));
        insert into fct_lancamento values ('c1', 'RECEITA', '2026-01-05', 30.00),
            ('c2', 'RECEITA', '2026-01-05', 70.00), ('c3', 'DESPESA', '2026-01-05', 40.00);
        create table fct_saldo_atual as select date '2026-01-20' as dt_saldo,
            -12.50::decimal(18, 2) as vl_saldo, 2 as nr_contas;
        """
    )
    yield c
    c.close()


def test_ler_marts_matches_table_columns(con):
    dados = carregar.ler_marts(con)
    for mart in carregar.MARTS:
        assert all(len(row) == len(mart.columns) for row in dados[mart.table])
    assert dados["dashboard_monthly_results"] == [
        (date(2026, 1, 1), Decimal("100.00"), Decimal("40.00"), Decimal("60.00"))
    ]
    assert dados["dashboard_overdue_entries"] == [
        (
            "L9",
            "DESPESA",
            "Aluguel",
            "Banco Exemplo",
            "Fornecedor Fictício",
            date(2026, 1, 10),
            Decimal("40.00"),
            5,
        )
    ]
    assert dados["dashboard_cash_balances"] == [(date(2026, 1, 20), Decimal("-12.50"), 2)]


def test_category_totals_are_ranked_per_month_and_type(con):
    linhas = carregar.ler_marts(con)["dashboard_category_totals"]
    assert linhas == [
        (date(2026, 1, 1), "DESPESA", "Aluguel", Decimal("40.00"), 1),
        (date(2026, 1, 1), "RECEITA", "Serviços", Decimal("70.00"), 1),
        (date(2026, 1, 1), "RECEITA", "Vendas", Decimal("30.00"), 2),
    ]


def test_mapear_linhas_prefixes_tenant_and_run():
    mart = carregar.MARTS[0]
    run = uuid.uuid4()
    row = (date(2026, 1, 1), 1, 2, 3)
    assert carregar.mapear_linhas(mart, [row], OFFICE, CLIENT, run) == [(OFFICE, CLIENT, run, *row)]
    with pytest.raises(ValueError):
        carregar.mapear_linhas(mart, [(1, 2)], OFFICE, CLIENT, run)


def test_insert_sql_lists_every_column():
    sql = carregar.insert_sql(carregar.MARTS[0])
    assert sql.startswith("insert into dashboard_monthly_results (office_id, client_id,")
    assert sql.count("%s") == 3 + len(carregar.MARTS[0].columns)


class FakeCursor:
    def __init__(self, log, fail_on):
        self.log, self.fail_on = log, fail_on

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        if self.fail_on and self.fail_on in sql:
            raise RuntimeError("boom")
        self.log.append(sql)

    def executemany(self, sql, rows):
        self.log.append(sql)


class FakeTransaction:
    def __init__(self, log):
        self.log = log

    def __enter__(self):
        self.log.append("BEGIN")

    def __exit__(self, exc_type, *exc):
        self.log.append("ROLLBACK" if exc_type else "COMMIT")
        return False


class FakeConn:
    def __init__(self, fail_on=None):
        self.log, self.fail_on = [], fail_on

    def transaction(self):
        return FakeTransaction(self.log)

    def cursor(self):
        return FakeCursor(self.log, self.fail_on)


def _gravar(conn, con):
    return carregar.gravar(
        conn,
        carregar.ler_marts(con),
        OFFICE,
        CLIENT,
        source="upload",
        reference_date=None,
        regime="caixa",
    )


def test_gravar_binds_office_and_role_then_replaces_in_one_transaction(con):
    conn = FakeConn()
    _gravar(conn, con)
    log = conn.log
    assert log[0] == "BEGIN" and log[-1] == "COMMIT"
    assert "set_config('app.office_id'" in log[1]
    assert log[2] == "set local role trs_job"
    assert log[3].startswith("insert into dashboard_refresh_runs")
    deletes = [i for i, s in enumerate(log) if s.startswith("delete from")]
    inserts = [i for i, s in enumerate(log) if s.startswith("insert into dashboard_") and i > 3]
    assert len(deletes) == 5 and len(inserts) == 5 and max(deletes) < min(inserts)
    assert "status = 'succeeded'" in log[-2]


def test_gravar_rolls_back_on_error(con):
    conn = FakeConn(fail_on="status = 'succeeded'")
    with pytest.raises(RuntimeError):
        _gravar(conn, con)
    assert conn.log[-1] == "ROLLBACK"


def test_carregar_requires_dsn(monkeypatch, tmp_path):
    monkeypatch.delenv(carregar.ENV_DSN, raising=False)
    with pytest.raises(RuntimeError, match=carregar.ENV_DSN):
        carregar.carregar(tmp_path / "x.duckdb", OFFICE, CLIENT)
