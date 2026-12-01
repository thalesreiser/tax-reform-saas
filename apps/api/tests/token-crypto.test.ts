import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  TokenCryptoError,
  currentTokenKey,
  decryptTokens,
  encryptTokens,
} from "../src/conta-azul/token-crypto.js"

// Shared with the Python job's tests: both sides must produce and accept the same envelope.
const vector = JSON.parse(
  readFileSync(
    new URL(
      "../../../pipelines/painel/pipeline/tests/fixtures/conta_azul/token-envelope-vector.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  nonce: string
  office_id: string
  key_version: number
  access_token: string
  refresh_token: string
  envelope: string
}

// FAKE key of the test vector (bytes 0..31), never a real secret.
const fakeKey = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString("base64")
const key = currentTokenKey({ CONTA_AZUL_TOKEN_KEY: fakeKey })
const officeId = vector.office_id
const tokens = { accessToken: vector.access_token, refreshToken: vector.refresh_token }

function flipByte(base64: string, index: number): string {
  const raw = Buffer.from(base64, "base64")
  raw[index] = (raw[index] ?? 0) ^ 0x01
  return raw.toString("base64")
}

describe("Conta Azul token envelope", () => {
  it("matches the cross-language test vector", () => {
    const encrypted = encryptTokens(officeId, tokens, key, Buffer.from(vector.nonce, "base64"))
    expect(encrypted).toEqual({ ciphertext: vector.envelope, keyVersion: vector.key_version })
    const fromVector = { ciphertext: vector.envelope, keyVersion: 1 }
    expect(decryptTokens(officeId, fromVector, key)).toEqual(tokens)
  })

  it("uses a fresh nonce on every encryption", () => {
    const a = encryptTokens(officeId, tokens, key)
    const b = encryptTokens(officeId, tokens, key)
    expect(a.ciphertext).not.toBe(b.ciphertext)
    expect(decryptTokens(officeId, b, key)).toEqual(tokens)
  })

  it.each([
    ["nonce", 0],
    ["ciphertext", 20],
    ["tag", -1],
  ])("rejects a tampered %s", (_part, index) => {
    const { ciphertext } = encryptTokens(officeId, tokens, key)
    const at = index < 0 ? Buffer.from(ciphertext, "base64").length + index : index
    const tampered = { ciphertext: flipByte(ciphertext, at), keyVersion: 1 }
    expect(() => decryptTokens(officeId, tampered, key)).toThrow(TokenCryptoError)
  })

  it("rejects an envelope moved to another office", () => {
    const encrypted = encryptTokens(officeId, tokens, key)
    const otherOffice = "99999999-2222-4333-8444-555555555555"
    expect(() => decryptTokens(otherOffice, encrypted, key)).toThrow("failed authentication")
  })

  it("rejects the wrong key without echoing it", () => {
    const encrypted = encryptTokens(officeId, tokens, key)
    const other = { key: Buffer.alloc(32, 7), version: 1 }
    let message = ""
    try {
      decryptTokens(officeId, encrypted, other)
    } catch (error) {
      message = String(error)
    }
    expect(message).toContain("failed authentication")
    expect(message).not.toContain(fakeKey)
    expect(message).not.toContain(tokens.refreshToken)
  })

  it("rejects an envelope of another key version", () => {
    const encrypted = encryptTokens(officeId, tokens, key)
    const v2 = currentTokenKey({
      CONTA_AZUL_TOKEN_KEY: fakeKey,
      CONTA_AZUL_TOKEN_KEY_VERSION: "2",
    })
    expect(() => decryptTokens(officeId, encrypted, v2)).toThrow("key version 1")
  })

  it.each([
    [{}, "is not set"],
    [{ CONTA_AZUL_TOKEN_KEY: Buffer.alloc(16).toString("base64") }, "32 bytes"],
    [{ CONTA_AZUL_TOKEN_KEY: fakeKey, CONTA_AZUL_TOKEN_KEY_VERSION: "0" }, "positive"],
  ])("validates the key settings %#", (env, message) => {
    expect(() => currentTokenKey(env)).toThrow(message)
  })
})
