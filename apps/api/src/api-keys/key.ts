import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { ApiKeyEnvironment } from "../db/schema.js"

/**
 * API key format (BE-03.1): `trs_<env>_<lookup>_<secret>`.
 *
 * - `trs_live_` / `trs_test_` make the key recognisable by secret scanners and by people.
 * - `lookup`: 12 hex characters (48 random bits), public; stored as is to find the row.
 * - `secret`: 32 random bytes in base64url (43 characters); only its HMAC is stored.
 */
const KEY_PATTERN = /^trs_(live|test)_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/

export interface IssuedKey {
  /** The full key, shown once to the office and never stored. */
  key: string
  lookupId: string
  /** HMAC-SHA-256(pepper, key), hex: the only form stored. */
  secretHash: string
}

export interface ParsedKey {
  environment: ApiKeyEnvironment
  lookupId: string
  key: string
}

/** The visible, non-secret prefix of a key, e.g. `trs_live_0123456789ab`. */
export function keyPrefix(environment: ApiKeyEnvironment, lookupId: string): string {
  return `trs_${environment}_${lookupId}`
}

/**
 * HMAC of the whole key under the server pepper. The key carries 256 random bits, so a slow hash
 * (bcrypt, argon2) adds nothing against guessing; the pepper keeps a leaked table useless without
 * the server secret.
 */
export function hashKey(pepper: string, key: string): string {
  return createHmac("sha256", pepper).update(key, "utf8").digest("hex")
}

export function issueKey(pepper: string, environment: ApiKeyEnvironment): IssuedKey {
  const lookupId = randomBytes(6).toString("hex")
  const key = `${keyPrefix(environment, lookupId)}_${randomBytes(32).toString("base64url")}`
  return { key, lookupId, secretHash: hashKey(pepper, key) }
}

export function parseKey(value: string): ParsedKey | undefined {
  const match = KEY_PATTERN.exec(value)
  if (match === null) return undefined
  const [, environment, lookupId] = match
  if ((environment !== "live" && environment !== "test") || lookupId === undefined) return undefined
  return { environment, lookupId, key: value }
}

/** Constant-time comparison of two hex HMACs (same length by construction). */
export function hashesMatch(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex")
  const actual = Buffer.from(actualHex, "hex")
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** The token of `Authorization: Bearer <token>`, or undefined. */
export function bearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined
  const match = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header)
  return match?.[1]
}
