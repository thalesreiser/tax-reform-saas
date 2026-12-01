"""Supabase Storage over its REST API, for the daily job (ADR 010, PNL-02.3).

Mirrors ``apps/api/src/dashboard/storage.ts``: one private bucket per office
(``painel-<office_id>``), the service key read at call time from ``SUPABASE_SERVICE_ROLE_KEY``
and never logged. Errors carry the HTTP status only, never the response body (it may echo the
request).
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Protocol
from urllib.parse import quote

import httpx

ENV_URL = "SUPABASE_URL"
ENV_KEY = "SUPABASE_SERVICE_ROLE_KEY"


def office_bucket(office_id: str) -> str:
    return f"painel-{str(office_id).lower()}"


class StorageError(RuntimeError):
    """A Storage call that failed; the message has the status only."""


class BucketMissingError(StorageError):
    """The office's bucket does not exist: the dashboard was not set up for it."""


class Storage(Protocol):
    def bucket_exists(self, bucket: str) -> bool: ...

    def download(self, bucket: str, path: str, destino: Path) -> None: ...

    def remove(self, bucket: str, paths: list[str]) -> None: ...


def _bucket_missing(response: httpx.Response) -> bool:
    if response.status_code not in (400, 404):
        return False
    try:
        body = response.json()
    except ValueError:
        return False
    return isinstance(body, dict) and body.get("error") == "Bucket not found"


class SupabaseStorage:
    def __init__(
        self,
        url: str | None = None,
        service_key: Callable[[], str | None] = lambda: os.environ.get(ENV_KEY),
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        base = url or os.environ.get(ENV_URL)
        if not base:
            raise StorageError(f"{ENV_URL} is not set")
        self._key = service_key
        self._http = httpx.Client(base_url=base, transport=transport, timeout=60.0)

    def close(self) -> None:
        self._http.close()

    def _headers(self) -> dict[str, str]:
        key = self._key()
        if not key:
            raise StorageError(f"{ENV_KEY} is not set")
        return {"authorization": f"Bearer {key}", "apikey": key}

    def _check(self, response: httpx.Response, action: str) -> None:
        if response.is_success:
            return
        if _bucket_missing(response):
            raise BucketMissingError("bucket not found")
        raise StorageError(f"storage {action} answered {response.status_code}")

    def bucket_exists(self, bucket: str) -> bool:
        response = self._http.get(f"/storage/v1/bucket/{quote(bucket)}", headers=self._headers())
        if response.status_code in (400, 404):
            return False
        self._check(response, "bucket")
        return True

    def download(self, bucket: str, path: str, destino: Path) -> None:
        url = f"/storage/v1/object/authenticated/{quote(bucket)}/{quote(path)}"
        with self._http.stream("GET", url, headers=self._headers()) as response:
            if not response.is_success:
                response.read()
            self._check(response, "download")
            with destino.open("wb") as arquivo:
                for chunk in response.iter_bytes():
                    arquivo.write(chunk)

    def remove(self, bucket: str, paths: list[str]) -> None:
        if not paths:
            return
        response = self._http.request(
            "DELETE",
            f"/storage/v1/object/{quote(bucket)}",
            headers=self._headers(),
            json={"prefixes": paths},
        )
        self._check(response, "remove")
