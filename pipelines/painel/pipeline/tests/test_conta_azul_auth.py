"""Tests for Conta Azul token renewal (INT-01.3). Mocked transport only, no real API calls."""

import base64
import logging
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs

import httpx
import pytest

from pipeline.conta_azul.auth import (
    ContaAzulAuthError,
    InMemoryTokenStore,
    OAuthConfig,
    ReauthorisationRequired,
    TokenProvider,
    TokenSet,
)

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
OFFICE = "escritorio-ficticio"
OLD = TokenSet("old-access-xyz", "old-refresh-xyz", NOW + timedelta(hours=1))
EXPIRED = TokenSet("old-access-xyz", "old-refresh-xyz", NOW + timedelta(minutes=2))
SECRET = "fake-client-secret"


@pytest.fixture(autouse=True)
def credentials(monkeypatch):
    monkeypatch.setenv("CONTA_AZUL_CLIENT_ID", "fake-client-id")
    monkeypatch.setenv("CONTA_AZUL_CLIENT_SECRET", SECRET)


def make_provider(store, handler, **config):
    http = httpx.Client(transport=httpx.MockTransport(handler))
    return TokenProvider(OFFICE, store, OAuthConfig(**config), http=http, clock=lambda: NOW)


def ok(body):
    return lambda request: httpx.Response(200, json=body)


ROTATED = {
    "access_token": "new-access-abc",
    "refresh_token": "new-refresh-abc",
    "expires_in": 3600,
}


def test_valid_token_is_returned_without_refresh():
    def handler(request):
        raise AssertionError("no call expected")

    provider = make_provider(InMemoryTokenStore({OFFICE: OLD}), handler)
    assert provider() == "old-access-xyz"


def test_refreshes_within_margin_and_persists_rotated_token():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json=ROTATED)

    store = InMemoryTokenStore({OFFICE: EXPIRED})
    assert make_provider(store, handler)() == "new-access-abc"
    saved = store.load(OFFICE)
    assert saved.refresh_token == "new-refresh-abc"
    assert saved.expires_at == NOW + timedelta(seconds=3600)
    request = calls[0]
    form = parse_qs(request.content.decode())
    assert form == {"grant_type": ["refresh_token"], "refresh_token": ["old-refresh-xyz"]}
    expected = base64.b64encode(f"fake-client-id:{SECRET}".encode()).decode()
    assert request.headers["authorization"] == f"Basic {expected}"


def test_body_auth_method_and_custom_url():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["form"] = parse_qs(request.content.decode())
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json=ROTATED)

    store = InMemoryTokenStore({OFFICE: EXPIRED})
    make_provider(store, handler, auth_method="body", token_url="https://auth.example.com/t")()
    assert seen["url"] == "https://auth.example.com/t"
    assert seen["form"]["client_secret"] == [SECRET]
    assert seen["auth"] is None


def test_keeps_refresh_token_when_not_rotated():
    store = InMemoryTokenStore({OFFICE: EXPIRED})
    make_provider(store, ok({"access_token": "new-access-abc", "expires_in": 3600}))()
    assert store.load(OFFICE).refresh_token == "old-refresh-xyz"


class FlakyStore(InMemoryTokenStore):
    def __init__(self, tokens, failures):
        super().__init__(tokens)
        self.failures = failures
        self.attempts = 0

    def save(self, office_id, tokens):
        self.attempts += 1
        if self.attempts <= self.failures:
            raise OSError("db down")
        super().save(office_id, tokens)


def make_retry_provider(store, sleeps):
    http = httpx.Client(transport=httpx.MockTransport(ok(ROTATED)))
    return TokenProvider(
        OFFICE, store, OAuthConfig(), http=http, clock=lambda: NOW, sleep=sleeps.append
    )


def test_save_is_retried_with_backoff():
    sleeps = []
    store = FlakyStore({OFFICE: EXPIRED}, failures=2)
    assert make_retry_provider(store, sleeps)() == "new-access-abc"
    assert store.attempts == 3
    assert sleeps == [1.0, 2.0]
    assert store.load(OFFICE).refresh_token == "new-refresh-abc"


def test_save_failure_does_not_hand_out_new_token():
    sleeps = []
    store = FlakyStore({OFFICE: EXPIRED}, failures=99)
    with pytest.raises(ContaAzulAuthError, match="after 3 attempts") as exc:
        make_retry_provider(store, sleeps)()
    assert store.attempts == 3
    assert sleeps == [1.0, 2.0]
    assert "new-access-abc" not in str(exc.value)
    assert store.load(OFFICE) == EXPIRED


def test_invalid_grant_requires_reauthorisation():
    def handler(request):
        return httpx.Response(400, json={"error": "invalid_grant"})

    with pytest.raises(ReauthorisationRequired, match="re-authorise") as exc:
        make_provider(InMemoryTokenStore({OFFICE: EXPIRED}), handler)()
    assert exc.value.office_id == OFFICE


def test_missing_tokens_requires_reauthorisation():
    with pytest.raises(ReauthorisationRequired):
        make_provider(InMemoryTokenStore(), ok(ROTATED))()


def test_other_errors_are_auth_errors_not_reauthorisation():
    def handler(request):
        return httpx.Response(500, text="oops")

    with pytest.raises(ContaAzulAuthError) as exc:
        make_provider(InMemoryTokenStore({OFFICE: EXPIRED}), handler)()
    assert not isinstance(exc.value, ReauthorisationRequired)
    assert "HTTP 500" in str(exc.value)


def test_missing_credentials_fail_clearly(monkeypatch):
    monkeypatch.delenv("CONTA_AZUL_CLIENT_SECRET")
    with pytest.raises(RuntimeError, match="CONTA_AZUL_CLIENT_SECRET"):
        make_provider(InMemoryTokenStore({OFFICE: EXPIRED}), ok(ROTATED))()


def test_tokens_and_secret_never_logged_or_in_errors(caplog):
    caplog.set_level(logging.DEBUG)
    secrets = ["old-access-xyz", "old-refresh-xyz", "new-access-abc", "new-refresh-abc", SECRET]

    make_provider(InMemoryTokenStore({OFFICE: EXPIRED}), ok(ROTATED))()

    def rejected(request):
        return httpx.Response(400, json={"error": "invalid_grant", "refresh_token": secrets[1]})

    def unreachable(request):
        raise httpx.ConnectError(f"failed {request.content.decode()}", request=request)

    messages = [repr(OLD), str(OLD)]
    for handler in (rejected, unreachable):
        with pytest.raises(ContaAzulAuthError) as exc:
            make_provider(InMemoryTokenStore({OFFICE: EXPIRED}), handler)()
        messages.append(str(exc.value))
        assert exc.value.__cause__ is None

    text = caplog.text + "\n".join(messages)
    assert caplog.records
    for secret in secrets:
        assert secret not in text
