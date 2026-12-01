"""AES-256-GCM envelope of an office's Conta Azul tokens (ADR 011).

Same format as ``apps/api/src/conta-azul/token-crypto.ts``; both are checked against
``tests/fixtures/conta_azul/token-envelope-vector.json``.

``token_ciphertext = base64(nonce[12] || ciphertext || tag[16])``; plaintext is UTF-8 JSON
``{"access_token": ..., "refresh_token": ...}``; additional authenticated data is UTF-8
``trs.conta_azul_tokens|<office_id>|<key_version>``. The key (``CONTA_AZUL_TOKEN_KEY``, base64 of
32 bytes) and its version (``CONTA_AZUL_TOKEN_KEY_VERSION``, default 1) are read at call time.
Keys and tokens are never logged nor put in exception messages.
"""

from __future__ import annotations

import base64
import binascii
import json
import os
import re
import secrets
from collections.abc import Mapping
from dataclasses import dataclass, field

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

KEY_ENV = "CONTA_AZUL_TOKEN_KEY"
KEY_VERSION_ENV = "CONTA_AZUL_TOKEN_KEY_VERSION"
NONCE_BYTES = 12
TAG_BYTES = 16
KEY_BYTES = 32


class TokenCryptoError(Exception):
    """The envelope or the key settings are invalid. Never carries key or token material."""


@dataclass(frozen=True)
class TokenKey:
    key: bytes = field(repr=False)
    version: int


def current_key(env: Mapping[str, str] | None = None) -> TokenKey:
    env = os.environ if env is None else env
    raw = env.get(KEY_ENV)
    if not raw:
        raise TokenCryptoError(f"{KEY_ENV} is not set")
    try:
        key = base64.b64decode(raw, validate=True)
    except binascii.Error:
        raise TokenCryptoError(f"{KEY_ENV} must be base64") from None
    if len(key) != KEY_BYTES:
        raise TokenCryptoError(f"{KEY_ENV} must be the base64 of {KEY_BYTES} bytes")
    version_raw = env.get(KEY_VERSION_ENV, "1")
    if not re.fullmatch(r"\d+", version_raw) or int(version_raw) < 1:
        raise TokenCryptoError(f"{KEY_VERSION_ENV} must be a positive integer")
    return TokenKey(key=key, version=int(version_raw))


def _aad(office_id: str, key_version: int) -> bytes:
    return f"trs.conta_azul_tokens|{office_id}|{key_version}".encode()


def encrypt_tokens(
    office_id: str,
    access_token: str,
    refresh_token: str,
    key: TokenKey,
    nonce: bytes | None = None,
) -> str:
    """Return the base64 envelope; ``nonce`` is a parameter only for the fixed test vector."""
    nonce = secrets.token_bytes(NONCE_BYTES) if nonce is None else nonce
    if len(nonce) != NONCE_BYTES:
        raise TokenCryptoError("nonce must be 12 bytes")
    plaintext = json.dumps(
        {"access_token": access_token, "refresh_token": refresh_token}, separators=(",", ":")
    ).encode()
    sealed = AESGCM(key.key).encrypt(nonce, plaintext, _aad(office_id, key.version))
    return base64.b64encode(nonce + sealed).decode()


def decrypt_tokens(
    office_id: str, envelope: str, key_version: int, key: TokenKey
) -> tuple[str, str]:
    """Return ``(access_token, refresh_token)``."""
    if key_version != key.version:
        raise TokenCryptoError(
            f"token encrypted with key version {key_version}, current is {key.version}"
        )
    try:
        raw = base64.b64decode(envelope, validate=True)
    except binascii.Error:
        raise TokenCryptoError("envelope is not base64") from None
    if len(raw) < NONCE_BYTES + TAG_BYTES:
        raise TokenCryptoError("envelope too short")
    try:
        plaintext = AESGCM(key.key).decrypt(
            raw[:NONCE_BYTES], raw[NONCE_BYTES:], _aad(office_id, key_version)
        )
    except InvalidTag:
        raise TokenCryptoError("token envelope failed authentication") from None
    body = json.loads(plaintext)
    access, refresh = body.get("access_token"), body.get("refresh_token")
    if not isinstance(access, str) or not isinstance(refresh, str):
        raise TokenCryptoError("token envelope has an unexpected shape")
    return access, refresh
