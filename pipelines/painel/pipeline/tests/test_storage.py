from __future__ import annotations

import json

import httpx
import pytest

from pipeline.storage import (
    BucketMissingError,
    StorageError,
    SupabaseStorage,
    office_bucket,
)

FAKE_KEY = "fake-service-key"


def _storage(handler) -> SupabaseStorage:
    return SupabaseStorage(
        "https://example.supabase.co",
        service_key=lambda: FAKE_KEY,
        transport=httpx.MockTransport(handler),
    )


def test_office_bucket_is_lowercase():
    assert office_bucket("ABC-1") == "painel-abc-1"


def test_download_writes_the_object(tmp_path):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, content=b"a;b\n1;2\n")

    destino = tmp_path / "x.csv"
    _storage(handler).download("painel-o", "c/u.csv", destino)

    assert destino.read_bytes() == b"a;b\n1;2\n"
    assert seen[0].url.path == "/storage/v1/object/authenticated/painel-o/c/u.csv"
    assert seen[0].headers["authorization"] == f"Bearer {FAKE_KEY}"


def test_missing_bucket_is_reported():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"statusCode": "404", "error": "Bucket not found"})

    storage = _storage(handler)
    assert storage.bucket_exists("painel-o") is False
    with pytest.raises(BucketMissingError):
        storage.remove("painel-o", ["c/u.csv"])


def test_errors_carry_the_status_only(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text=f"echo {FAKE_KEY}")

    with pytest.raises(StorageError) as info:
        _storage(handler).download("painel-o", "c/u.csv", tmp_path / "x.csv")
    assert "500" in str(info.value)
    assert FAKE_KEY not in str(info.value)


def test_remove_sends_the_prefixes():
    bodies = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append((request.method, request.url.path, json.loads(request.content)))
        return httpx.Response(200, json=[])

    storage = _storage(handler)
    storage.remove("painel-o", [])
    storage.remove("painel-o", ["c/1.csv", "c/2.xlsx"])
    assert bodies == [
        ("DELETE", "/storage/v1/object/painel-o", {"prefixes": ["c/1.csv", "c/2.xlsx"]})
    ]


def test_missing_key_fails_before_any_call():
    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover
        raise AssertionError("no request expected")

    storage = SupabaseStorage(
        "https://example.supabase.co",
        service_key=lambda: None,
        transport=httpx.MockTransport(handler),
    )
    with pytest.raises(StorageError, match="SUPABASE_SERVICE_ROLE_KEY"):
        storage.bucket_exists("painel-o")
