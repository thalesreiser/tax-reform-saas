"""Export the financeiro marts to pre-aggregated JSON for the site (RNF-08).

Usage: ``python -m pipeline.exportar --db dados/<id>.duckdb --saida web/src/data/<id>/``

Writes ``<saida>/financeiro.json``. Amounts are JSON numbers rounded to 2 decimal places (BRL),
so charts can use them directly; the marts keep the exact DECIMAL(18, 2) values.
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb

ARQUIVO = "financeiro.json"
DIAS_REALIZADO = 90
DIAS_PREVISTO = 30
TOP_VENCIDOS = 10
TOP_CATEGORIAS = 5
TIPOS = {"RECEITA": "receber", "DESPESA": "pagar"}


def _vl(valor: Decimal | float | int | None) -> float:
    return round(float(valor or 0), 2)


def _mes(dt: date) -> str:
    return dt.strftime("%Y-%m")


def _linhas(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any] | None = None) -> list:
    return con.execute(sql, params or []).fetchall()


def _serie_mensal(con: duckdb.DuckDBPyConnection, dt_ref: date) -> list[dict[str, Any]]:
    linhas = _linhas(
        con,
        "select dt_inicio_mes, vl_receita, vl_despesa, vl_resultado from fct_resultado_mensal "
        "where dt_inicio_mes <= ? order by dt_inicio_mes",
        [dt_ref],
    )
    return [
        {"mes": _mes(m), "receita": _vl(r), "despesa": _vl(d), "resultado": _vl(res)}
        for m, r, d, res in linhas
    ]


def _comparativo(serie: list[dict[str, Any]], dt_ref: date) -> dict[str, Any]:
    por_mes = {item["mes"]: item for item in serie}
    atual = dt_ref.replace(day=1)
    anterior = (atual - timedelta(days=1)).replace(day=1)
    ano_anterior = atual.replace(year=atual.year - 1)

    def valores(dt: date) -> dict[str, Any]:
        item = por_mes.get(_mes(dt), {"receita": 0.0, "despesa": 0.0, "resultado": 0.0})
        return {"mes": _mes(dt), **{k: item[k] for k in ("receita", "despesa", "resultado")}}

    return {
        "atual": valores(atual),
        "mes_anterior": valores(anterior),
        "mesmo_mes_ano_anterior": valores(ano_anterior),
    }


def _fluxo_caixa(con: duckdb.DuckDBPyConnection, dt_ref: date) -> list[dict[str, Any]]:
    inicio = dt_ref - timedelta(days=DIAS_REALIZADO - 1)
    fim = dt_ref + timedelta(days=DIAS_PREVISTO)
    linhas = _linhas(
        con,
        "select dt_data, vl_entrada_realizada, vl_saida_realizada, vl_entrada_prevista, "
        "vl_saida_prevista from fct_fluxo_caixa_diario where dt_data between ? and ?",
        [inicio, fim],
    )
    por_dia = {linha[0]: linha[1:] for linha in linhas}
    dias = []
    for n in range((fim - inicio).days + 1):
        dia = inicio + timedelta(days=n)
        er, sr, ep, sp = por_dia.get(dia, (0, 0, 0, 0))
        dias.append(
            {
                "data": dia.isoformat(),
                "previsao": dia > dt_ref,
                "entrada_realizada": _vl(er),
                "saida_realizada": _vl(sr),
                "entrada_prevista": _vl(ep),
                "saida_prevista": _vl(sp),
            }
        )
    return dias


def _vencidos(con: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    resultado: dict[str, Any] = {}
    for tp, chave in TIPOS.items():
        qtd, total = _linhas(
            con,
            "select count(*), sum(vl_lancamento) from fct_lancamento_vencido "
            "where tp_lancamento = ?",
            [tp],
        )[0]
        top = _linhas(
            con,
            "select v.id_lancamento, v.nm_contraparte, c.nm_categoria, v.dt_vencimento, "
            "v.nr_dias_atraso, v.vl_lancamento from fct_lancamento_vencido as v "
            "left join dim_categoria as c on c.id_categoria = v.id_categoria "
            "where v.tp_lancamento = ? "
            "order by v.vl_lancamento desc, v.dt_vencimento, v.id_lancamento limit ?",
            [tp, TOP_VENCIDOS],
        )
        resultado[chave] = {
            "quantidade": qtd,
            "total": _vl(total),
            "top": [
                {
                    "id": id_,
                    "contraparte": contraparte,
                    "categoria": categoria,
                    "vencimento": venc.isoformat(),
                    "dias_atraso": dias,
                    "valor": _vl(valor),
                }
                for id_, contraparte, categoria, venc, dias, valor in top
            ],
        }
    return resultado


def _top_categorias(con: duckdb.DuckDBPyConnection, dt_ref: date) -> list[dict[str, Any]]:
    linhas = _linhas(
        con,
        """
        with base as (
            select d.dt_inicio_mes, l.tp_lancamento, c.nm_categoria, sum(l.vl_lancamento) as vl
            from fct_lancamento as l
            inner join dim_data as d on d.dt_data = l.dt_resultado
            inner join dim_categoria as c on c.id_categoria = l.id_categoria
            where d.dt_inicio_mes <= ?
            group by all
        )
        select dt_inicio_mes, tp_lancamento, nm_categoria, vl from (
            select *, row_number() over (
                partition by dt_inicio_mes, tp_lancamento order by vl desc, nm_categoria
            ) as nr
            from base
        ) where nr <= ?
        order by dt_inicio_mes, tp_lancamento, vl desc, nm_categoria
        """,
        [dt_ref, TOP_CATEGORIAS],
    )
    meses: dict[str, dict[str, Any]] = {}
    for mes, tp, categoria, valor in linhas:
        item = meses.setdefault(_mes(mes), {"mes": _mes(mes), "receita": [], "despesa": []})
        item[tp.lower()].append({"categoria": categoria, "valor": _vl(valor)})
    return list(meses.values())


def exportar(db: Path, saida: Path, dt_ref: date, regime: str) -> Path:
    with duckdb.connect(str(db), read_only=True) as con:
        serie = _serie_mensal(con, dt_ref)
        dados = {
            "meta": {
                "dt_referencia": dt_ref.isoformat(),
                "dt_atualizacao": datetime.now(UTC).isoformat(timespec="seconds"),
                "regime": regime,
                "moeda": "BRL",
            },
            "resultado_mensal": serie,
            "comparativo": _comparativo(serie, dt_ref),
            "fluxo_caixa_diario": _fluxo_caixa(con, dt_ref),
            "vencidos": _vencidos(con),
            "top_categorias": _top_categorias(con, dt_ref),
        }
    saida.mkdir(parents=True, exist_ok=True)
    arquivo = saida / ARQUIVO
    texto = json.dumps(dados, ensure_ascii=False, separators=(",", ":"))
    arquivo.write_text(texto, encoding="utf-8")
    return arquivo


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Exporta os marts financeiros para JSON.")
    parser.add_argument("--db", required=True, type=Path, help="arquivo DuckDB do cliente")
    parser.add_argument("--saida", required=True, type=Path, help="pasta de saída do JSON")
    parser.add_argument(
        "--dt-referencia",
        type=date.fromisoformat,
        default=date.today(),
        help="mesma data da var dt_referencia do dbt (aaaa-mm-dd); padrão hoje",
    )
    parser.add_argument("--regime", choices=["caixa", "competencia"], default="caixa")
    args = parser.parse_args(argv)
    arquivo = exportar(args.db, args.saida, args.dt_referencia, args.regime)
    print(f"{arquivo}: {arquivo.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
