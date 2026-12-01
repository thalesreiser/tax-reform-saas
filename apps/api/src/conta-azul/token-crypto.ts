import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

/**
 * AES-256-GCM encryption of an office's Conta Azul tokens (ADR 011). The Python job reads and
 * writes the same format in pipelines/painel/pipeline/conta_azul/token_crypto.py.
 *
 * Envelope (column `conta_azul_connections.token_ciphertext`, text):
 *   base64( nonce (12 random bytes) || ciphertext || GCM tag (16 bytes) )
 * - plaintext: UTF-8 JSON `{"access_token": "...", "refresh_token": "..."}`;
 * - additional authenticated data: UTF-8 `trs.conta_azul_tokens|<office_id>|<key_version>`, so an
 *   envelope copied to another office's row, or relabelled with another key version, fails;
 * - `token_key_version` names the key used; the access token expiry (`token_expires_at`) is not
 *   secret and stays in clear.
 *
 * The key is read at call time from CONTA_AZUL_TOKEN_KEY (base64 of 32 bytes) and its version
 * from CONTA_AZUL_TOKEN_KEY_VERSION (default 1). Rotation re-encrypts the column (not automated in
 * the pilot), so an envelope of another version is rejected. Keys and tokens are never logged or
 * put in error messages.
 */

export const TOKEN_KEY_ENV = "CONTA_AZUL_TOKEN_KEY"
export const TOKEN_KEY_VERSION_ENV = "CONTA_AZUL_TOKEN_KEY_VERSION"

const NONCE_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

export interface ContaAzulTokens {
  accessToken: string
  refreshToken: string
}

export interface EncryptedTokens {
  ciphertext: string
  keyVersion: number
}

export interface TokenKey {
  key: Buffer
  version: number
}

export class TokenCryptoError extends Error {
  override name = "TokenCryptoError"
}

export function currentTokenKey(env: NodeJS.ProcessEnv = process.env): TokenKey {
  const raw = env[TOKEN_KEY_ENV]
  if (raw === undefined || raw === "") throw new TokenCryptoError(`${TOKEN_KEY_ENV} is not set`)
  const key = Buffer.from(raw, "base64")
  if (key.length !== KEY_BYTES) {
    throw new TokenCryptoError(`${TOKEN_KEY_ENV} must be the base64 of ${KEY_BYTES} bytes`)
  }
  const versionRaw = env[TOKEN_KEY_VERSION_ENV] ?? "1"
  const version = Number(versionRaw)
  if (!/^\d+$/.test(versionRaw) || !Number.isSafeInteger(version) || version < 1) {
    throw new TokenCryptoError(`${TOKEN_KEY_VERSION_ENV} must be a positive integer`)
  }
  return { key, version }
}

function aad(officeId: string, keyVersion: number): Buffer {
  return Buffer.from(`trs.conta_azul_tokens|${officeId}|${keyVersion}`, "utf8")
}

/** Encrypts with a fresh random nonce; `nonce` is a parameter only for the fixed test vector. */
export function encryptTokens(
  officeId: string,
  tokens: ContaAzulTokens,
  key: TokenKey = currentTokenKey(),
  nonce: Buffer = randomBytes(NONCE_BYTES),
): EncryptedTokens {
  if (nonce.length !== NONCE_BYTES) throw new TokenCryptoError("nonce must be 12 bytes")
  const plaintext = JSON.stringify({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
  })
  const cipher = createCipheriv("aes-256-gcm", key.key, nonce, { authTagLength: TAG_BYTES })
  cipher.setAAD(aad(officeId, key.version))
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const ciphertext = Buffer.concat([nonce, body, cipher.getAuthTag()]).toString("base64")
  return { ciphertext, keyVersion: key.version }
}

export function decryptTokens(
  officeId: string,
  encrypted: EncryptedTokens,
  key: TokenKey = currentTokenKey(),
): ContaAzulTokens {
  if (encrypted.keyVersion !== key.version) {
    throw new TokenCryptoError(
      `token encrypted with key version ${encrypted.keyVersion}, current is ${key.version}`,
    )
  }
  const raw = Buffer.from(encrypted.ciphertext, "base64")
  if (raw.length < NONCE_BYTES + TAG_BYTES) throw new TokenCryptoError("envelope too short")
  const nonce = raw.subarray(0, NONCE_BYTES)
  const tag = raw.subarray(raw.length - TAG_BYTES)
  const body = raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES)
  let plaintext: string
  try {
    const decipher = createDecipheriv("aes-256-gcm", key.key, nonce, { authTagLength: TAG_BYTES })
    decipher.setAAD(aad(officeId, encrypted.keyVersion))
    decipher.setAuthTag(tag)
    plaintext = Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")
  } catch {
    // No cause attached: it adds nothing and must not echo key material.
    throw new TokenCryptoError("token envelope failed authentication")
  }
  const parsed = JSON.parse(plaintext) as { access_token?: unknown; refresh_token?: unknown }
  if (typeof parsed.access_token !== "string" || typeof parsed.refresh_token !== "string") {
    throw new TokenCryptoError("token envelope has an unexpected shape")
  }
  return { accessToken: parsed.access_token, refreshToken: parsed.refresh_token }
}
