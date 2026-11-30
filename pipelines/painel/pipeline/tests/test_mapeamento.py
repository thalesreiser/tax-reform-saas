import json
from typing import Any

import pytest

from pipeline.mapeamento import (
    _SCHEMA,
    SCHEMA_PATH,
    Colunas,
    MapeamentoArquivo,
    MapeamentoContaAzul,
    MapeamentoInvalidoError,
    load_mapeamento,
)

EXEMPLO = SCHEMA_PATH.parent / "mapeamento.exemplo.json"


def _exemplo() -> dict[str, Any]:
    return json.loads(EXEMPLO.read_text(encoding="utf-8"))


def test_example_is_valid() -> None:
    mapeamento = load_mapeamento(_exemplo())
    assert isinstance(mapeamento, MapeamentoArquivo)
    assert mapeamento.mapeamento_colunas.vl_lancamento == "Valor (R$)"


def test_defaults() -> None:
    mapeamento = load_mapeamento({"tipo": "contaazul", "kpis_ativos": ["receita"]})
    assert isinstance(mapeamento, MapeamentoContaAzul)
    assert (mapeamento.regime, mapeamento.formato_numero, mapeamento.formato_data) == (
        "caixa",
        "br",
        "dd/mm/aaaa",
    )


def test_models_match_schema_fields() -> None:
    arquivo, contaazul = (v for v in _SCHEMA["anyOf"])
    assert set(MapeamentoArquivo.model_fields) == set(arquivo["properties"])
    assert set(MapeamentoContaAzul.model_fields) == set(contaazul["properties"])
    colunas = arquivo["properties"]["mapeamento_colunas"]
    assert set(Colunas.model_fields) == set(colunas["properties"])
    obrigatorias = {n for n, f in Colunas.model_fields.items() if f.is_required()}
    assert obrigatorias == set(colunas["required"])


@pytest.mark.parametrize(
    ("mudanca", "campo"),
    [
        ({"tipo": "pdf"}, "tipo"),
        ({"mapeamento_colunas": {"dt_vencimento": "V"}}, "vl_lancamento"),
        ({"mapeamento_colunas": {**_exemplo()["mapeamento_colunas"], "x": "X"}}, "x"),
        ({"kpis_ativos": ["lucro"]}, "kpis_ativos"),
        ({"kpis_ativos": ["receita", "receita"]}, "kpis_ativos"),
        ({"kpis_ativos": []}, "kpis_ativos"),
        ({"regime": "misto"}, "regime"),
        ({"formato_data": "dd.mm"}, "formato_data"),
        ({"extra": True}, "extra"),
    ],
)
def test_rejects_invalid(mudanca: dict[str, Any], campo: str) -> None:
    with pytest.raises(MapeamentoInvalidoError, match=campo):
        load_mapeamento({**_exemplo(), **mudanca})
