import csv
import hashlib
import io
from datetime import datetime
from pathlib import Path

from pipeline import gerador_demo as g


def test_csv_is_deterministic() -> None:
    a = hashlib.sha256(g.csv_lancamentos()).hexdigest()
    b = hashlib.sha256(g.csv_lancamentos()).hexdigest()
    assert a == b
    assert a != hashlib.sha256(g.csv_lancamentos(seed=1)).hexdigest()


def test_csv_columns_match_mapping() -> None:
    linhas = list(csv.reader(io.StringIO(g.csv_lancamentos().decode("utf-8")), delimiter=";"))
    assert linhas[0] == list(g.mapeamento("demo-bpo").values())
    assert len(linhas) > 300


def test_lancamentos_mix() -> None:
    linhas = g.gerar_lancamentos()
    assert {linha["tp_lancamento"] for linha in linhas} == {"Receita", "Despesa"}
    vencidos = [
        linha
        for linha in linhas
        if not linha["dt_pagamento"]
        and datetime.strptime(linha["dt_vencimento"], "%d/%m/%Y").date() <= g.DATA_REFERENCIA
    ]
    assert vencidos
    assert any("," in linha["vl_lancamento"] for linha in linhas)


def test_main_writes_csv(tmp_path: Path) -> None:
    g.main(["--saida", str(tmp_path)])
    assert (tmp_path / "demo-bpo" / "lancamentos.csv").read_bytes() == g.csv_lancamentos()
