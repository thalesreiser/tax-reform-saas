from __future__ import annotations

from pathlib import Path

import pytest

from pipeline.storage import BucketMissingError


class FakeStorage:
    """In-memory Storage: only buckets added to ``objects`` exist."""

    def __init__(self) -> None:
        self.objects: dict[str, dict[str, bytes]] = {}

    def _bucket(self, bucket: str) -> dict[str, bytes]:
        if bucket not in self.objects:
            raise BucketMissingError("bucket not found")
        return self.objects[bucket]

    def bucket_exists(self, bucket: str) -> bool:
        return bucket in self.objects

    def download(self, bucket: str, path: str, destino: Path) -> None:
        destino.write_bytes(self._bucket(bucket)[path])

    def remove(self, bucket: str, paths: list[str]) -> None:
        objects = self._bucket(bucket)
        for path in paths:
            objects.pop(path, None)


@pytest.fixture
def fake_storage() -> FakeStorage:
    return FakeStorage()
