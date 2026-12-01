"""Token envelope (ADR 011): the vector shared with apps/api, tampering, wrong key. FAKE keys."""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest

from pipeline.conta_azul.token_crypto import (
    TokenCryptoError,
    TokenKey,
    current_key,
    decrypt_tokens,
    encrypt_tokens,
)

VECTOR = json.loads(
    (Path(__file__).parent / "fixtures/conta_azul/token-envelope-vector.json").read_text("utf-8")
)
# FAKE key of the vector: the bytes 0..31.
FAKE_KEY = base64.b64encode(bytes(range(32))).decode()
KEY = current_key({"CONTA_AZUL_TOKEN_KEY": FAKE_KEY})
OFFICE = VECTOR["office_id"]


def test_matches_the_vector_shared_with_the_api():
    nonce = base64.b64decode(VECTOR["nonce"])
    envelope = encrypt_tokens(OFFICE, VECTOR["access_token"], VECTOR["refresh_token"], KEY, nonce)
    assert envelope == VECTOR["envelope"]
    tokens = decrypt_tokens(OFFICE, VECTOR["envelope"], VECTOR["key_version"], KEY)
    assert tokens == (VECTOR["access_token"], VECTOR["refresh_token"])


def test_fresh_nonce_each_time():
    a = encrypt_tokens(OFFICE, "a", "r", KEY)
    b = encrypt_tokens(OFFICE, "a", "r", KEY)
    assert a != b
    assert decrypt_tokens(OFFICE, b, 1, KEY) == ("a", "r")


@pytest.mark.parametrize("index", [0, 20, -1], ids=["nonce", "ciphertext", "tag"])
def test_tampering_is_detected(index):
    raw = bytearray(base64.b64decode(VECTOR["envelope"]))
    raw[index] ^= 0x01
    with pytest.raises(TokenCryptoError, match="failed authentication"):
        decrypt_tokens(OFFICE, base64.b64encode(raw).decode(), 1, KEY)


def test_envelope_of_another_office_is_rejected():
    with pytest.raises(TokenCryptoError, match="failed authentication"):
        decrypt_tokens("99999999-2222-4333-8444-555555555555", VECTOR["envelope"], 1, KEY)


def test_wrong_key_is_rejected_without_echoing_secrets():
    with pytest.raises(TokenCryptoError) as info:
        decrypt_tokens(OFFICE, VECTOR["envelope"], 1, TokenKey(key=bytes(32), version=1))
    assert FAKE_KEY not in str(info.value)
    assert VECTOR["refresh_token"] not in str(info.value)
    assert FAKE_KEY not in repr(KEY)


def test_other_key_version_is_rejected():
    v2 = current_key({"CONTA_AZUL_TOKEN_KEY": FAKE_KEY, "CONTA_AZUL_TOKEN_KEY_VERSION": "2"})
    with pytest.raises(TokenCryptoError, match="key version 1"):
        decrypt_tokens(OFFICE, VECTOR["envelope"], 1, v2)


@pytest.mark.parametrize(
    "env",
    [
        {},
        {"CONTA_AZUL_TOKEN_KEY": base64.b64encode(bytes(16)).decode()},
        {"CONTA_AZUL_TOKEN_KEY": FAKE_KEY, "CONTA_AZUL_TOKEN_KEY_VERSION": "0"},
    ],
)
def test_key_settings_are_validated(env):
    with pytest.raises(TokenCryptoError):
        current_key(env)
