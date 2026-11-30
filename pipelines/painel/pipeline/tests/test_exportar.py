import json
from datetime import date, timedelta
from pathlib import Path

import duckdb
import pytest

from pipeline.exportar import ARQUIVO, exportar, main

DT_REF = date(2026, 11, 20)
LIMITE_BYTES = 500 * 1024


def _criar_marts(db: Path, n_meses: int = 3, n_lanc_dia: int = 1) -> None:
    con = duckdb.connect(str(db))
    con.execute(
        "create table dim_data as select cast(d as date) as dt_data, "
        "cast(date_trunc('month', d) as date) as dt_inicio_mes "
        "from generate_series(date '2024-01-01', date '2027-12-31', interval 1 day) t(d)"
    )
    con.execute(
        "create table dim_categoria (id_categoria varchar, nm_categoria varchar, "
        "tp_lancamento varchar)"
    )
    cats = [(f"c{i}", f"Categoria {i}", "RECEITA" if i % 2 else "DESPESA") for i in range(20)]
    con.executemany("insert into dim_categoria values (?, ?, ?)", cats)
    con.execute(
        "create table fct_lancamento (id_lancamento varchar, id_categoria varchar, "
        "dt_resultado date, tp_lancamento varchar, vl_lancamento decimal(18, 2))"
    )
    con.execute(
        "create table fct_lancamento_vencido (id_lancamento varchar, id_categoria varchar, "
        "tp_lancamento varchar, dt_vencimento date, nm_contraparte varchar, "
        "vl_lancamento decimal(18, 2), nr_dias_atraso integer)"
    )
    linhas, vencidos = [], []
    inicio = DT_REF - timedelta(days=30 * n_meses)
    for n in range((DT_REF - inicio).days + 1):
        dia = inicio + timedelta(days=n)
        for k in range(n_lanc_dia):
            cat = cats[(n + k) % len(cats)]
            linhas.append((f"l{n}-{k}", cat[0], dia, cat[2], 100 + k))
            if n % 7 == 0:
                atraso = (DT_REF - dia).days
                vencidos.append((f"l{n}-{k}", cat[0], cat[2], dia, f"Empresa {k}", 50 + n, atraso))
    con.executemany("insert into fct_lancamento values (?, ?, ?, ?, ?)", linhas)
    con.executemany("insert into fct_lancamento_vencido values (?, ?, ?, ?, ?, ?, ?)", vencidos)
    con.execute(
        "create table fct_resultado_mensal as select d.dt_inicio_mes, "
        "sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end) as vl_receita, "
        "sum(case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end) as vl_despesa, "
        "sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else -vl_lancamento end) "
        "as vl_resultado from fct_lancamento l join dim_data d on d.dt_data = l.dt_resultado "
        "group by 1"
    )
    con.execute(
        "create table fct_fluxo_caixa_diario as select dt_resultado as dt_data, "
        "sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end) "
        "as vl_entrada_realizada, "
        "sum(case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end) "
        "as vl_saida_realizada, 0.0 as vl_entrada_prevista, 0.0 as vl_saida_prevista "
        "from fct_lancamento group by 1"
    )
    con.close()


@pytest.fixture
def json_exportado(tmp_path: Path) -> dict:
    db = tmp_path / "c.duckdb"
    _criar_marts(db)
    arquivo = exportar(db, tmp_path / "out", DT_REF, "caixa")
    return json.loads(arquivo.read_text(encoding="utf-8"))


def test_meta(json_exportado: dict) -> None:
    meta = json_exportado["meta"]
    assert meta["dt_referencia"] == "2026-11-20"
    assert meta["regime"] == "caixa"
    assert meta["dt_atualizacao"]


def test_resultado_e_comparativo(json_exportado: dict) -> None:
    serie = json_exportado["resultado_mensal"]
    assert [m["mes"] for m in serie] == sorted(m["mes"] for m in serie)
    for m in serie:
        assert m["resultado"] == pytest.approx(m["receita"] - m["despesa"])
    comp = json_exportado["comparativo"]
    assert comp["atual"]["mes"] == "2026-11"
    assert comp["mes_anterior"]["mes"] == "2026-10"
    assert comp["mesmo_mes_ano_anterior"] == {
        "mes": "2025-11",
        "receita": 0.0,
        "despesa": 0.0,
        "resultado": 0.0,
    }


def test_fluxo_caixa_janela(json_exportado: dict) -> None:
    dias = json_exportado["fluxo_caixa_diario"]
    assert len(dias) == 120
    assert dias[0]["data"] == "2026-08-23"
    assert dias[-1]["data"] == "2026-12-20"
    assert sum(not d["previsao"] for d in dias) == 90


def test_vencidos_top10(json_exportado: dict) -> None:
    for chave in ("receber", "pagar"):
        bloco = json_exportado["vencidos"][chave]
        assert bloco["quantidade"] > 0
        assert len(bloco["top"]) <= 10
        valores = [item["valor"] for item in bloco["top"]]
        assert valores == sorted(valores, reverse=True)


def test_top_categorias(json_exportado: dict) -> None:
    for mes in json_exportado["top_categorias"]:
        assert len(mes["receita"]) <= 5
        assert len(mes["despesa"]) <= 5


def test_valores_com_duas_casas(json_exportado: dict) -> None:
    for m in json_exportado["resultado_mensal"]:
        for v in (m["receita"], m["despesa"], m["resultado"]):
            assert round(v, 2) == v


def test_tamanho_abaixo_de_500kb(tmp_path: Path) -> None:
    # Two years with 20 entries a day is well above a small office's volume.
    db = tmp_path / "grande.duckdb"
    _criar_marts(db, n_meses=24, n_lanc_dia=20)
    main(["--db", str(db), "--saida", str(tmp_path / "out"), "--dt-referencia", "2026-11-20"])
    assert (tmp_path / "out" / ARQUIVO).stat().st_size < LIMITE_BYTES
