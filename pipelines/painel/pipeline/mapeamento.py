"""Column mapping of a client's source (PNL-02.1), validated with schemas/mapeamento.schema.json.

The schema is generated from the zod schema in packages/shared-types (the single source of truth,
shared with the API); a test there fails when the committed file drifts. The mapping comes from a
dict here; reading it from `dashboard_client_mappings` comes with the refresh job (PNL-02.3).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "schemas" / "mapeamento.schema.json"
_SCHEMA: dict[str, Any] = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
_ARQUIVO, _CONTAAZUL = (v["properties"] for v in _SCHEMA["anyOf"])
_COLUNAS = _ARQUIVO["mapeamento_colunas"]

KPIS: frozenset[str] = frozenset(_ARQUIVO["kpis_ativos"]["items"]["enum"])
COLUNAS: frozenset[str] = frozenset(_COLUNAS["properties"])
COLUNAS_OBRIGATORIAS: frozenset[str] = frozenset(_COLUNAS["required"])

Texto = Annotated[str, Field(min_length=1, max_length=200)]
FormatoNumero = Literal["br", "us"]
FormatoData = Literal["dd/mm/aaaa", "aaaa-mm-dd", "mm/dd/aaaa"]
Regime = Literal["caixa", "competencia"]


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    formato_numero: FormatoNumero = "br"
    formato_data: FormatoData = "dd/mm/aaaa"
    regime: Regime = "caixa"
    kpis_ativos: list[str] = Field(min_length=1)

    @field_validator("kpis_ativos")
    @classmethod
    def _kpis_validos(cls, kpis: list[str]) -> list[str]:
        invalidos = [k for k in kpis if k not in KPIS]
        if invalidos:
            raise ValueError(f"KPIs {invalidos} não existem (válidos: {sorted(KPIS)})")
        if len(set(kpis)) != len(kpis):
            raise ValueError("há KPIs repetidos")
        return kpis


class Colunas(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id_lancamento: Texto | None = None
    dt_competencia: Texto | None = None
    dt_vencimento: Texto
    dt_pagamento: Texto | None = None
    vl_lancamento: Texto
    tp_lancamento: Texto
    nm_categoria: Texto
    nm_conta: Texto | None = None
    nm_contraparte: Texto | None = None


class MapeamentoArquivo(_Base):
    tipo: Literal["csv", "xlsx"]
    mapeamento_colunas: Colunas
    separador: Annotated[str, Field(min_length=1, max_length=1)] | None = None
    aba: Texto | None = None
    encoding: Texto | None = None


class MapeamentoContaAzul(_Base):
    tipo: Literal["contaazul"]


Mapeamento = Annotated[MapeamentoArquivo | MapeamentoContaAzul, Field(discriminator="tipo")]
_ADAPTER: TypeAdapter[MapeamentoArquivo | MapeamentoContaAzul] = TypeAdapter(Mapeamento)


class MapeamentoInvalidoError(ValueError):
    """A mapping that does not follow the schema; the message names the field."""


def load_mapeamento(dados: dict[str, Any]) -> MapeamentoArquivo | MapeamentoContaAzul:
    """Validate a mapping dict, raising MapeamentoInvalidoError naming each bad field."""
    try:
        return _ADAPTER.validate_python(dados)
    except ValidationError as exc:
        erros = "; ".join(
            f"campo '{'.'.join(str(p) for p in e['loc']) or '(raiz)'}': {e['msg']}"
            for e in exc.errors()
        )
        raise MapeamentoInvalidoError(erros) from exc
