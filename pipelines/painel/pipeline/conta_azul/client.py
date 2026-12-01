"""HTTP client for the Conta Azul API v2 financial endpoints (INT-01.2, ADR 005).

Written from the published OpenAPI spec only; no real call has been made yet (ADR 005, Q-B).
The access token comes from a callable, so token refresh and storage stay in auth.py (INT-01.3).
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from typing import Any

import httpx

BASE_URL = "https://api-v2.contaazul.com"
TAMANHO_PAGINA = 1000  # largest value of the tamanho_pagina enum
STATUS_REPETIR = frozenset({429, 500, 502, 503, 504})
_FINANCEIRO = "/v1/financeiro/eventos-financeiros"


class ContaAzulError(RuntimeError):
    """A request that failed after retries, or a response that does not match the spec."""


class ContaAzulClient:
    """Read-only client with pagination, client-side throttling and backoff on 429/5xx."""

    def __init__(
        self,
        token: Callable[[], str],
        *,
        transport: httpx.BaseTransport | None = None,
        base_url: str = BASE_URL,
        tentativas: int = 5,
        espera_base: float = 2.0,
        intervalo_minimo: float = 1.5,
        dormir: Callable[[float], None] = time.sleep,
        relogio: Callable[[], float] = time.monotonic,
    ) -> None:
        self._token = token
        self._http = httpx.Client(base_url=base_url, transport=transport, timeout=30.0)
        self._tentativas = tentativas
        self._espera_base = espera_base
        self._intervalo_minimo = intervalo_minimo  # 1.5 s = 40 requests per minute
        self._dormir = dormir
        self._relogio = relogio
        self._ultima: float | None = None

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> ContaAzulClient:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _aguardar_vez(self) -> None:
        agora = self._relogio()
        if self._ultima is not None and agora - self._ultima < self._intervalo_minimo:
            self._dormir(self._intervalo_minimo - (agora - self._ultima))
        self._ultima = self._relogio()

    def get(self, caminho: str, params: dict[str, Any] | None = None) -> Any:
        """GET with retries; waits Retry-After when sent, else exponential backoff."""
        for tentativa in range(self._tentativas):
            self._aguardar_vez()
            resposta = self._http.get(
                caminho, params=params, headers={"Authorization": f"Bearer {self._token()}"}
            )
            if resposta.status_code not in STATUS_REPETIR:
                break
            if tentativa < self._tentativas - 1:
                retry_after = resposta.headers.get("Retry-After", "")
                espera = self._espera_base * 2**tentativa
                self._dormir(float(retry_after) if retry_after.isdigit() else espera)
        if resposta.is_error:
            raise ContaAzulError(f"GET {caminho}: HTTP {resposta.status_code}")
        return resposta.json()

    def paginar(self, caminho: str, params: dict[str, Any] | None = None) -> Iterator[dict]:
        """Yield every item of a list endpoint ({itens_totais, itens}), page by page."""
        pagina, lidos = 1, 0
        while True:
            corpo = self.get(
                caminho, {**(params or {}), "pagina": pagina, "tamanho_pagina": TAMANHO_PAGINA}
            )
            try:
                itens, total = corpo["itens"], corpo["itens_totais"]
            except (KeyError, TypeError) as exc:
                raise ContaAzulError(f"GET {caminho}: resposta fora do formato esperado") from exc
            yield from itens
            lidos += len(itens)
            if not itens or lidos >= total:
                return
            pagina += 1

    def contas_a_receber(self, vencimento_de: str, vencimento_ate: str) -> Iterator[dict]:
        return self._buscar("contas-a-receber", vencimento_de, vencimento_ate)

    def contas_a_pagar(self, vencimento_de: str, vencimento_ate: str) -> Iterator[dict]:
        return self._buscar("contas-a-pagar", vencimento_de, vencimento_ate)

    def _buscar(self, recurso: str, de: str, ate: str) -> Iterator[dict]:
        filtro = {"data_vencimento_de": de, "data_vencimento_ate": ate}
        return self.paginar(f"{_FINANCEIRO}/{recurso}/buscar", filtro)

    def parcela(self, id_parcela: str) -> dict:
        return self.get(f"{_FINANCEIRO}/parcelas/{id_parcela}")

    def categorias(self) -> Iterator[dict]:
        return self.paginar("/v1/categorias", {"permite_apenas_filhos": "false"})

    def contas_financeiras(self) -> Iterator[dict]:
        return self.paginar("/v1/conta-financeira")

    def saldo_atual(self, id_conta: str) -> float:
        return self.get(f"/v1/conta-financeira/{id_conta}/saldo-atual")["saldo_atual"]
