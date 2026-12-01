"""OAuth token renewal for the Conta Azul connector (INT-01.3).

Ported from painel-clientes (``pipeline/conta_azul``). Tokens live per office in an encrypted
Postgres column of this repository (ADR 011). The Postgres ``TokenStore`` is built with the token
encryption task (AES-256-GCM in the application, ADR 011), not here; this module only defines the
interface it must satisfy (``TokenStore``) and an in-memory implementation for tests.

The API client takes a callable returning a valid access token: ``TokenProvider`` is that callable.

Tokens are never logged, never put in exception messages and hidden from ``repr``.

Decisions (Thales, 2026-11-30):

- A failed ``save`` of a rotated token is retried with backoff (``OAuthConfig.save_attempts``)
  before the office's run fails without using the new token. A per-office row lock
  (``SELECT ... FOR UPDATE``) around load/refresh/save is the job of the Postgres store built
  with the token encryption task (ADR 011), so two runs never rotate the same token concurrently.
- ``CONTA_AZUL_CLIENT_ID`` / ``CONTA_AZUL_CLIENT_SECRET`` live in the platform secrets next to the
  ADR 011 encryption key (not per-repository GitHub secrets) and reach the job as environment
  variables, read at call time.
- The access token is refreshed 5 minutes before it expires.
"""

from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Protocol

import httpx

logger = logging.getLogger(__name__)

# Unverified (spike INT-01.1): third-party source, Conta Azul does not document it publicly.
DEFAULT_TOKEN_URL = "https://auth.contaazul.com/oauth2/token"
CLIENT_ID_ENV = "CONTA_AZUL_CLIENT_ID"
CLIENT_SECRET_ENV = "CONTA_AZUL_CLIENT_SECRET"


@dataclass(frozen=True)
class TokenSet:
    """Tokens of one office. ``expires_at`` is the access token expiry, timezone-aware."""

    access_token: str = field(repr=False)
    refresh_token: str = field(repr=False)
    expires_at: datetime


class TokenStore(Protocol):
    """Per-office token storage.

    The production implementation (Postgres, built with the token encryption task: AES-256-GCM in
    the application, ADR 011) decrypts on ``load`` and encrypts on
    ``save``, under row-level security. ``save`` must be durable when it returns: the provider
    only uses a new access token after ``save`` succeeded, because a rotated refresh token that is
    lost locks the office out.
    """

    def load(self, office_id: str) -> TokenSet | None:
        """Return the office's tokens, or ``None`` if it never authorised."""
        ...

    def save(self, office_id: str, tokens: TokenSet) -> None:
        """Persist the office's tokens, replacing the previous ones."""
        ...


class InMemoryTokenStore:
    """``TokenStore`` kept in a dict. For tests only."""

    def __init__(self, tokens: dict[str, TokenSet] | None = None) -> None:
        self._tokens = dict(tokens or {})

    def load(self, office_id: str) -> TokenSet | None:
        return self._tokens.get(office_id)

    def save(self, office_id: str, tokens: TokenSet) -> None:
        self._tokens[office_id] = tokens


class ContaAzulAuthError(Exception):
    """Token renewal failed for one office."""

    def __init__(self, office_id: str, message: str) -> None:
        super().__init__(f"office {office_id}: {message}")
        self.office_id = office_id


class ReauthorisationRequired(ContaAzulAuthError):
    """The office must re-authorise the app in Conta Azul (no tokens, or refresh rejected)."""


@dataclass(frozen=True)
class OAuthConfig:
    """Token endpoint settings. Endpoint and auth method are unverified (spike INT-01.1)."""

    token_url: str = DEFAULT_TOKEN_URL
    # "basic": HTTP Basic client_id:client_secret (spike); "body": credentials as form fields.
    auth_method: Literal["basic", "body"] = "basic"
    refresh_margin: timedelta = timedelta(minutes=5)
    timeout: float = 30.0
    # Retries of TokenStore.save after a refresh; delay doubles from save_backoff seconds.
    save_attempts: int = 3
    save_backoff: float = 1.0


def _client_credentials() -> tuple[str, str]:
    client_id = os.environ.get(CLIENT_ID_ENV)
    client_secret = os.environ.get(CLIENT_SECRET_ENV)
    if not client_id or not client_secret:
        raise RuntimeError(f"{CLIENT_ID_ENV} and {CLIENT_SECRET_ENV} must be set")
    return client_id, client_secret


def _utcnow() -> datetime:
    return datetime.now(UTC)


class TokenProvider:
    """Callable returning a valid access token for one office, refreshing when needed."""

    def __init__(
        self,
        office_id: str,
        store: TokenStore,
        config: OAuthConfig | None = None,
        http: httpx.Client | None = None,
        clock: Callable[[], datetime] = _utcnow,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._sleep = sleep
        self.office_id = office_id
        self._store = store
        self._config = config or OAuthConfig()
        self._http = http or httpx.Client(timeout=self._config.timeout)
        self._clock = clock

    def __call__(self) -> str:
        tokens = self._store.load(self.office_id)
        if tokens is None:
            raise ReauthorisationRequired(self.office_id, "no Conta Azul tokens stored")
        if tokens.expires_at - self._config.refresh_margin > self._clock():
            return tokens.access_token
        try:
            return self._refresh(tokens).access_token
        except BaseException:
            # A store that locked the row on load (PostgresTokenStore) lets go of it.
            release = getattr(self._store, "release", None)
            if callable(release):
                release(self.office_id)
            raise

    def _refresh(self, current: TokenSet) -> TokenSet:
        client_id, client_secret = _client_credentials()
        data = {"grant_type": "refresh_token", "refresh_token": current.refresh_token}
        auth = None
        if self._config.auth_method == "basic":
            auth = httpx.BasicAuth(client_id, client_secret)
        else:
            data |= {"client_id": client_id, "client_secret": client_secret}

        logger.info("Refreshing Conta Azul token for office %s", self.office_id)
        try:
            response = self._http.post(self._config.token_url, data=data, auth=auth)
        except httpx.HTTPError as exc:
            # Only the exception type: its message may carry the request.
            reason = f"token endpoint unreachable ({type(exc).__name__})"
            raise ContaAzulAuthError(self.office_id, reason) from None

        body = _json_or_empty(response)
        error = body.get("error") if isinstance(body.get("error"), str) else None
        if response.status_code >= 400:
            if error == "invalid_grant":
                reason = "refresh token rejected (invalid_grant); office must re-authorise"
                raise ReauthorisationRequired(self.office_id, reason)
            reason = f"token refresh failed: HTTP {response.status_code} {error or ''}".strip()
            raise ContaAzulAuthError(self.office_id, reason)

        access = body.get("access_token")
        expires_in = body.get("expires_in")
        if not isinstance(access, str) or not isinstance(expires_in, int | float):
            raise ContaAzulAuthError(self.office_id, "token response missing fields")
        # Without rotation the endpoint returns no refresh token: keep the current one.
        refresh = body.get("refresh_token") or current.refresh_token
        new = TokenSet(
            access_token=access,
            refresh_token=refresh,
            expires_at=self._clock() + timedelta(seconds=expires_in),
        )
        # Persist before use: if this fails the new access token is never handed out.
        self._save_with_retry(new)
        logger.info("Conta Azul token refreshed for office %s", self.office_id)
        return new

    def _save_with_retry(self, tokens: TokenSet) -> None:
        attempts = max(1, self._config.save_attempts)
        for attempt in range(1, attempts + 1):
            try:
                self._store.save(self.office_id, tokens)
                return
            except Exception as exc:  # any store failure is retried
                logger.warning(
                    "Saving Conta Azul token for office %s failed (attempt %d/%d, %s)",
                    self.office_id,
                    attempt,
                    attempts,
                    type(exc).__name__,
                )
                if attempt < attempts:
                    self._sleep(self._config.save_backoff * 2 ** (attempt - 1))
        reason = f"could not save rotated token after {attempts} attempts; new token not used"
        raise ContaAzulAuthError(self.office_id, reason) from None


def _json_or_empty(response: httpx.Response) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}
