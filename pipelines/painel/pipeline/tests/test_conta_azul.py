import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import duckdb
import httpx
import pytest

from pipeline.conta_azul.client import ContaAzulClient, ContaAzulError
from pipeline.conta_azul.mapeamento import janela, ler_conta_azul, saldos
from pipeline.ingest import gravar

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "conta_azul"
FIN = "/v1/financeiro/eventos-financeiros"
ROTAS = {
    f"{FIN}/contas-a-receber/buscar": "contas-a-receber.json",
    f"{FIN}/contas-a-pagar/buscar": "contas-a-pagar.json",
    f"{FIN}/parcelas/r-001": "parcela-r-001.json",
    f"{FIN}/parcelas/r-002": "parcela-r-002.json",
    "/v1/categorias": "categorias.json",
    "/v1/conta-financeira": "conta-financeira.json",
}


def _fixture(nome: str) -> dict:
    return json.loads((FIXTURES / nome).read_text(encoding="utf-8"))


def _cliente(handler, dormir=None) -> ContaAzulClient:
    return ContaAzulClient(
        lambda: "token-ficticio",
        transport=httpx.MockTransport(handler),
        intervalo_minimo=0,
        dormir=dormir or (lambda _s: None),
    )


def _api(pedidos: list[httpx.Request]):
    def handler(pedido: httpx.Request) -> httpx.Response:
        pedidos.append(pedido)
        assert pedido.headers["Authorization"] == "Bearer token-ficticio"
        caminho = pedido.url.path
        if caminho.endswith("/saldo-atual"):
            return httpx.Response(200, json={"saldo_atual": 1234.5})
        if caminho not in ROTAS:
            return httpx.Response(404)
        return httpx.Response(200, json=_fixture(ROTAS[caminho]))

    return handler


def test_janela_de_24_meses_para_tras_e_12_para_frente() -> None:
    assert janela(date(2026, 11, 30)) == ("2024-11-30", "2027-11-30")
    assert janela(date(2028, 2, 29)) == ("2026-02-28", "2029-02-28")


def test_le_parcelas_no_formato_canonico() -> None:
    pedidos: list[httpx.Request] = []
    with _cliente(_api(pedidos)) as cliente:
        resultado = ler_conta_azul(cliente, date(2026, 11, 30))

    assert resultado.rejeitados == []
    assert resultado.linhas == [
        (
            "r-001",
            date(2026, 10, 1),
            date(2026, 10, 5),
            date(2026, 10, 6),
            Decimal("1500.00"),
            "RECEITA",
            "Serviços",  # rateio: first category takes the whole amount
            "Banco Exemplo",
            "Padaria Exemplo Ltda",
        ),
        (
            "r-002:1",
            date(2026, 11, 1),
            date(2026, 11, 10),
            date(2026, 11, 12),
            Decimal("300.00"),
            "RECEITA",
            "Serviços",  # name from /v1/categorias
            "Caixa Fictício",  # name from /v1/conta-financeira
            "Padaria Exemplo Ltda",
        ),
        (
            "r-002:2",
            date(2026, 11, 1),
            date(2026, 11, 10),
            None,
            Decimal("500.00"),
            "RECEITA",
            "Serviços",
            None,
            "Padaria Exemplo Ltda",
        ),
        # r-003 (PERDIDO, nothing paid) produces no row.
        (
            "p-001",
            date(2026, 12, 1),
            date(2026, 12, 10),
            None,
            Decimal("2000.00"),
            "DESPESA",
            "Aluguel",
            None,
            "Imobiliária Fictícia S.A.",
        ),
    ]
    busca = next(p for p in pedidos if p.url.path.endswith("contas-a-receber/buscar"))
    assert busca.url.params["data_vencimento_de"] == "2024-11-30"
    assert busca.url.params["data_vencimento_ate"] == "2027-11-30"
    assert busca.url.params["tamanho_pagina"] == "1000"
    detalhes = [p.url.path for p in pedidos if "/parcelas/" in p.url.path]
    assert detalhes == [f"{FIN}/parcelas/r-001", f"{FIN}/parcelas/r-002"]


def test_grava_no_mesmo_raw_do_csv(tmp_path: Path) -> None:
    with _cliente(_api([])) as cliente:
        resultado = ler_conta_azul(cliente, date(2026, 11, 30))
    db = tmp_path / "painel.duckdb"
    gravar(resultado, "financeiro", db)
    with duckdb.connect(str(db)) as con:
        total = con.execute("select count(*), sum(vl_lancamento) from raw_financeiro").fetchone()
    assert total == (4, Decimal("4300.00"))


def test_pagina_ate_itens_totais() -> None:
    paginas = {"1": [{"id": "a"}, {"id": "b"}], "2": [{"id": "c"}]}

    def handler(pedido: httpx.Request) -> httpx.Response:
        itens = paginas[pedido.url.params["pagina"]]
        return httpx.Response(200, json={"itens_totais": 3, "itens": itens})

    with _cliente(handler) as cliente:
        assert [i["id"] for i in cliente.paginar("/x")] == ["a", "b", "c"]


def test_repete_em_429_e_5xx_com_backoff() -> None:
    respostas = iter([429, 503, 200])
    esperas: list[float] = []

    def handler(_pedido: httpx.Request) -> httpx.Response:
        status = next(respostas)
        return httpx.Response(status, json={"saldo_atual": 10.0} if status == 200 else {})

    with _cliente(handler, esperas.append) as cliente:
        assert cliente.saldo_atual("cf-1") == 10.0
    assert esperas == [2.0, 4.0]


def test_respeita_retry_after_e_desiste_apos_tentativas() -> None:
    esperas: list[float] = []

    def handler(_pedido: httpx.Request) -> httpx.Response:
        return httpx.Response(429, headers={"Retry-After": "7"})

    with _cliente(handler, esperas.append) as cliente, pytest.raises(ContaAzulError, match="429"):
        cliente.get("/x")
    assert esperas == [7.0] * 4


def test_erro_4xx_nao_repete() -> None:
    chamadas = []

    def handler(pedido: httpx.Request) -> httpx.Response:
        chamadas.append(pedido)
        return httpx.Response(401)

    with _cliente(handler) as cliente, pytest.raises(ContaAzulError, match="401"):
        cliente.get("/x")
    assert len(chamadas) == 1


def test_limita_ritmo_de_requisicoes() -> None:
    esperas: list[float] = []
    cliente = ContaAzulClient(
        lambda: "t",
        transport=httpx.MockTransport(lambda _p: httpx.Response(200, json={})),
        dormir=esperas.append,
        relogio=lambda: 100.0,
    )
    cliente.get("/x")
    cliente.get("/x")
    assert esperas == [1.5]


def test_resposta_fora_do_formato_falha() -> None:
    handler = lambda _p: httpx.Response(200, json={"dados": []})  # noqa: E731
    with _cliente(handler) as cliente, pytest.raises(ContaAzulError, match="formato"):
        list(cliente.paginar("/x"))


def test_saldos_por_conta() -> None:
    with _cliente(_api([])) as cliente:
        assert saldos(cliente) == {
            "Banco Exemplo": Decimal("1234.50"),
            "Caixa Fictício": Decimal("1234.50"),
        }


def test_saldos_vao_para_raw_saldo(tmp_path: Path) -> None:
    with _cliente(_api([])) as cliente:
        resultado = ler_conta_azul(cliente, date(2026, 11, 30))
    db = tmp_path / "painel.duckdb"
    gravar(resultado, "financeiro", db, tmp_path / "rejeitados.csv")
    with duckdb.connect(str(db)) as con:
        linhas = con.execute("select * from raw_saldo order by nm_conta").fetchall()
    assert linhas == [
        ("Banco Exemplo", Decimal("1234.50"), date(2026, 11, 30)),
        ("Caixa Fictício", Decimal("1234.50"), date(2026, 11, 30)),
    ]


def test_saldo_fora_do_formato_falha() -> None:
    def handler(pedido: httpx.Request) -> httpx.Response:
        if pedido.url.path.endswith("/saldo-atual"):
            return httpx.Response(200, json={"outro": 1})
        return httpx.Response(200, json=_fixture("conta-financeira.json"))

    with _cliente(handler) as cliente, pytest.raises(ContaAzulError):
        saldos(cliente)
