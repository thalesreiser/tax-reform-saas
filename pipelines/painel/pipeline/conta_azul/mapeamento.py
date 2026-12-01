"""Map Conta Azul installments to the canonical rows of raw_financeiro (INT-01.2, ADR 005).

Rows go through pipeline.ingest.converter, as in the CSV/XLSX path, so dbt does not change.

Rules applied (see the PR's questions for Thales):
- Window: due date from 24 months before `hoje` to 12 months after it (forecast needs open items).
- Payments (Q-A): each paid installment's detail is fetched; each `baixa` becomes one row with its
  own dt_pagamento and amount. Any unpaid remainder (`nao_pago`) becomes one open row.
- Several categories (rateio) without per-category amounts: the whole amount goes to the first
  category listed; the others are ignored.
- Status PERDIDO or RENEGOCIADO: the unpaid remainder is dropped (it is not a receivable or
  payable any more); amounts already paid are kept.
- Balances (INT-01.4): the current balance of each active account goes to raw_saldo, dated `hoje`.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from pipeline.config import COLUNAS, COLUNAS_OBRIGATORIAS
from pipeline.conta_azul.client import ContaAzulClient, ContaAzulError
from pipeline.ingest import ConversaoError, Resultado, converter, converter_valor

COLUNAS_SAIDA = [
    "id_lancamento",
    "dt_competencia",
    "dt_vencimento",
    "dt_pagamento",
    "vl_lancamento",
    "tp_lancamento",
    "nm_categoria",
    "nm_conta",
    "nm_contraparte",
]
assert set(COLUNAS_SAIDA) == COLUNAS["financeiro"]
STATUS_SEM_SALDO = frozenset({"PERDIDO", "RENEGOCIADO"})
ORIGEM = "conta-azul"


def _meses(dia: date, meses: int) -> date:
    total = dia.year * 12 + dia.month - 1 + meses
    ano, mes = divmod(total, 12)
    for d in (dia.day, 30, 29, 28):
        try:
            return date(ano, mes + 1, d)
        except ValueError:
            continue
    raise AssertionError("unreachable")


def janela(hoje: date) -> tuple[str, str]:
    return _meses(hoje, -24).isoformat(), _meses(hoje, 12).isoformat()


def _nome(obj: Any) -> str | None:
    return obj.get("nome") if isinstance(obj, dict) else None


def _valor_baixa(baixa: dict) -> Any:
    valor = baixa["valor_composicao"]
    return valor["valor_bruto"] if isinstance(valor, dict) else valor


def linhas_da_parcela(
    item: dict, tipo: str, detalhe: dict | None, contas: dict[str, str], cats: dict[str, str]
) -> list[dict[str, Any]]:
    """Canonical rows (unconverted) for one search item and its detail, if paid."""
    categorias = item.get("categorias") or []
    primeira = categorias[0] if categorias else {}
    categoria = _nome(primeira) or cats.get(primeira.get("id", ""))
    contraparte = item.get("cliente") if tipo == "RECEITA" else item.get("fornecedor")
    base = {
        "dt_competencia": item.get("data_competencia"),
        "dt_vencimento": item["data_vencimento"],
        "tp_lancamento": tipo,
        "nm_categoria": categoria,
        "nm_contraparte": _nome(contraparte),
    }
    baixas = (detalhe or {}).get("baixas") or []
    linhas = []
    for baixa in baixas:
        conta = baixa.get("conta_financeira") or (detalhe or {}).get("conta_financeira") or {}
        linhas.append(
            {
                **base,
                "dt_pagamento": baixa["data_pagamento"],
                "vl_lancamento": _valor_baixa(baixa),
                "nm_conta": _nome(conta) or contas.get(conta.get("id", "")),
            }
        )
    if item.get("nao_pago") and item.get("status") not in STATUS_SEM_SALDO:
        linhas.append({**base, "dt_pagamento": None, "vl_lancamento": item["nao_pago"]})
    for n, linha in enumerate(linhas, start=1):
        linha["id_lancamento"] = item["id"] if len(linhas) == 1 else f"{item['id']}:{n}"
    return linhas


def ler_conta_azul(cliente: ContaAzulClient, hoje: date) -> Resultado:
    """Read the full window (Q-D option 1) and return converted rows and rejections."""
    de, ate = janela(hoje)
    contas = {c["id"]: c["nome"] for c in cliente.contas_financeiras()}
    cats = {c["id"]: c["nome"] for c in cliente.categorias()}
    resultado = Resultado(colunas=list(COLUNAS_SAIDA))
    obrigatorias = COLUNAS_OBRIGATORIAS["financeiro"]
    fontes = (("RECEITA", cliente.contas_a_receber), ("DESPESA", cliente.contas_a_pagar))
    numero = 0
    for tipo, buscar in fontes:
        for item in buscar(de, ate):
            try:
                detalhe = cliente.parcela(item["id"]) if item.get("pago") else None
                brutas = linhas_da_parcela(item, tipo, detalhe, contas, cats)
            except KeyError as exc:
                raise ContaAzulError(f"parcela fora do formato esperado: falta {exc}") from exc
            for bruta in brutas:
                numero += 1
                convertida, erros = [], []
                for coluna in COLUNAS_SAIDA:
                    valor = bruta.get(coluna)
                    try:
                        novo = converter(coluna, valor)
                        if novo is None and coluna in obrigatorias:
                            raise ConversaoError("valor obrigatório vazio")
                    except ConversaoError as exc:
                        erros.append((ORIGEM, numero, coluna, str(valor or ""), str(exc)))
                        continue
                    convertida.append(novo)
                if erros:
                    resultado.rejeitados.extend(erros)
                else:
                    resultado.linhas.append(tuple(convertida))
    resultado.saldos = [(nome, valor, hoje) for nome, valor in saldos(cliente).items()]
    return resultado


def saldos(cliente: ContaAzulClient) -> dict[str, Decimal]:
    """Current balance per active financial account name, as a 2-decimal Decimal."""
    try:
        return {
            c["nome"]: converter_valor(cliente.saldo_atual(c["id"]))
            for c in cliente.contas_financeiras()
            if c.get("ativo", True)
        }
    except (KeyError, ConversaoError) as exc:
        raise ContaAzulError(f"saldo fora do formato esperado: {exc}") from exc
