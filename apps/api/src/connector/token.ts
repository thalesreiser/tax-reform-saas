import { randomBytes, randomInt } from "node:crypto"
import { hashKey } from "../api-keys/key.js"

/**
 * Connector credentials of the Domínio local connector (ADR 014, DOM-03.1).
 *
 * - Pairing code: 10 characters of Crockford base32 (50 random bits), shown as `XXXXX-XXXXX` in
 *   the web app and typed into the connector. Short-lived and single-use; only its HMAC is stored.
 * - Token: `trsc_<lookup>_<secret>`; `lookup` is 12 hex characters (public, finds the row) and
 *   `secret` is 32 random bytes in base64url. Only HMAC-SHA-256(pepper, token) is stored.
 */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const CODE_LENGTH = 10
const TOKEN_PATTERN = /^trsc_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/
const VERSION_PATTERN = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/

export interface IssuedPairingCode {
  /** Shown once in the web app, e.g. `7KQ2M-X9D4A`. */
  code: string
  codeHash: string
}

export interface IssuedConnectorToken {
  /** Sent once to the connector and never stored. */
  token: string
  lookupId: string
  secretHash: string
}

/**
 * Canonical form of a typed code: upper case, without separators, with the Crockford aliases
 * (O to 0, I and L to 1). Undefined when it cannot be a code.
 */
export function normalizePairingCode(input: string): string | undefined {
  const code = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")
  if (code.length !== CODE_LENGTH) return undefined
  return [...code].every((c) => CROCKFORD.includes(c)) ? code : undefined
}

/** Domain-separated from token hashes, so a code hash can never match a token hash. */
export function hashPairingCode(pepper: string, normalizedCode: string): string {
  return hashKey(pepper, `pair:${normalizedCode}`)
}

export function issuePairingCode(pepper: string): IssuedPairingCode {
  let raw = ""
  for (let i = 0; i < CODE_LENGTH; i++) raw += CROCKFORD.charAt(randomInt(CROCKFORD.length))
  return { code: `${raw.slice(0, 5)}-${raw.slice(5)}`, codeHash: hashPairingCode(pepper, raw) }
}

export function connectorTokenPrefix(lookupId: string): string {
  return `trsc_${lookupId}`
}

export function issueConnectorToken(pepper: string): IssuedConnectorToken {
  const lookupId = randomBytes(6).toString("hex")
  const token = `${connectorTokenPrefix(lookupId)}_${randomBytes(32).toString("base64url")}`
  return { token, lookupId, secretHash: hashKey(pepper, token) }
}

/** The lookup id of a well-formed token, for DOM-03.2 authentication; undefined otherwise. */
export function parseConnectorToken(value: string): { lookupId: string } | undefined {
  const lookupId = TOKEN_PATTERN.exec(value)?.[1]
  return lookupId === undefined ? undefined : { lookupId }
}

function versionParts(version: string): [number, number, number] | undefined {
  const match = VERSION_PATTERN.exec(version)
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export const isConnectorVersion = (version: string): boolean =>
  versionParts(version) !== undefined

/** True when `version` (MAJOR.MINOR.PATCH) is at least `minimum`; false when malformed. */
export function meetsMinimumVersion(version: string, minimum: string): boolean {
  const actual = versionParts(version)
  const required = versionParts(minimum)
  if (actual === undefined || required === undefined) return false
  for (let i = 0; i < 3; i++) {
    const a = actual[i] ?? 0
    const r = required[i] ?? 0
    if (a !== r) return a > r
  }
  return true
}
