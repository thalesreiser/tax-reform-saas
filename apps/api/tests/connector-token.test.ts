import { describe, expect, it } from "vitest"
import { hashKey } from "../src/api-keys/key.js"
import {
  hashPairingCode,
  issueConnectorToken,
  issuePairingCode,
  meetsMinimumVersion,
  normalizePairingCode,
  parseConnectorToken,
} from "../src/connector/token.js"

// Placeholder pepper, clearly fake; never a real secret.
const PEPPER = "test-pepper-test-pepper-test-pepper-0000"

describe("connector pairing code", () => {
  it("is 10 Crockford base32 characters shown in two groups, stored only as an HMAC", () => {
    const { code, codeHash } = issuePairingCode(PEPPER)
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/)
    expect(codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(codeHash).toBe(hashPairingCode(PEPPER, code.replace("-", "")))
    expect(issuePairingCode(PEPPER).code).not.toBe(code)
  })

  it("accepts the code as typed: lower case, spaces, dashes and look-alike letters", () => {
    expect(normalizePairingCode(" 7kq2m-x9d4a ")).toBe("7KQ2MX9D4A")
    expect(normalizePairingCode("OIL23-45678")).toBe("0112345678")
    expect(normalizePairingCode("7KQ2M")).toBeUndefined()
    expect(normalizePairingCode("7KQ2M-X9D4U")).toBeUndefined()
  })

  it("never hashes a code like a token", () => {
    expect(hashPairingCode(PEPPER, "7KQ2MX9D4A")).not.toBe(hashKey(PEPPER, "7KQ2MX9D4A"))
  })
})

describe("connector token", () => {
  it("has a public lookup id and a 256-bit secret, stored only as an HMAC", () => {
    const issued = issueConnectorToken(PEPPER)
    expect(issued.token).toMatch(/^trsc_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/)
    expect(issued.secretHash).toBe(hashKey(PEPPER, issued.token))
    expect(parseConnectorToken(issued.token)).toEqual({ lookupId: issued.lookupId })
    expect(parseConnectorToken("trs_live_0123456789ab_x")).toBeUndefined()
  })
})

describe("minimum connector version", () => {
  it.each([
    ["1.0.0", "1.0.0", true],
    ["1.2.0", "1.10.0", false],
    ["1.10.0", "1.2.0", true],
    ["2.0.0", "1.99.99", true],
    ["0.9.9", "1.0.0", false],
    ["1.0", "1.0.0", false],
    ["1.0.0-beta", "1.0.0", false],
  ])("%s against minimum %s is %s", (version, minimum, expected) => {
    expect(meetsMinimumVersion(version, minimum)).toBe(expected)
  })
})
