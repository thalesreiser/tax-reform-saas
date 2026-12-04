import { describe, expect, it } from "vitest"
import {
  bearerToken,
  hashKey,
  hashesMatch,
  issueKey,
  keyPrefix,
  parseKey,
} from "../src/api-keys/key.js"

// Placeholder pepper, clearly fake; never a real secret.
const PEPPER = "test-pepper-test-pepper-test-pepper-0000"

describe("API key format", () => {
  it("issues trs_<env>_<lookup>_<secret> keys and stores only their HMAC", () => {
    const issued = issueKey(PEPPER, "live")
    expect(issued.key).toMatch(/^trs_live_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/)
    expect(issued.key.startsWith(keyPrefix("live", issued.lookupId))).toBe(true)
    expect(issued.secretHash).toMatch(/^[0-9a-f]{64}$/)
    expect(issued.secretHash).toBe(hashKey(PEPPER, issued.key))
    expect(issued.secretHash).not.toContain(issued.key.slice(-43))
  })

  it("never issues the same key twice", () => {
    const keys = new Set(Array.from({ length: 50 }, () => issueKey(PEPPER, "test").key))
    expect(keys.size).toBe(50)
  })

  it("depends on the pepper", () => {
    const { key } = issueKey(PEPPER, "test")
    expect(hashKey(PEPPER, key)).not.toBe(hashKey(`${PEPPER}-other`, key))
  })

  it("parses its own keys and rejects anything else", () => {
    const { key, lookupId } = issueKey(PEPPER, "test")
    expect(parseKey(key)).toEqual({ environment: "test", lookupId, key })
    for (const bad of [
      "",
      "trs_prod_0123456789ab_" + "a".repeat(43),
      "trs_live_0123456789AB_" + "a".repeat(43),
      "trs_live_0123456789ab_" + "a".repeat(42),
      `${key} `,
      `x${key}`,
    ]) {
      expect(parseKey(bad)).toBeUndefined()
    }
  })

  it("compares hashes", () => {
    const a = hashKey(PEPPER, "a")
    expect(hashesMatch(a, a)).toBe(true)
    expect(hashesMatch(a, hashKey(PEPPER, "b"))).toBe(false)
    expect(hashesMatch(a, "")).toBe(false)
  })

  it("reads the bearer token", () => {
    expect(bearerToken("Bearer abc")).toBe("abc")
    expect(bearerToken("bearer abc")).toBe("abc")
    expect(bearerToken(undefined)).toBeUndefined()
    expect(bearerToken("Basic abc")).toBeUndefined()
    expect(bearerToken("Bearer a b")).toBeUndefined()
  })
})
