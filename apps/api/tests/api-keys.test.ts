import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance } from "fastify"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  bearerToken,
  hashKey,
  hashesMatch,
  issueKey,
  keyPrefix,
  parseKey,
} from "../src/api-keys/key.js"
import { registerApiKeyAuth } from "../src/api-keys/plugin.js"
import { type Db, createDb } from "../src/db/client.js"
import { errorHandler } from "../src/problem.js"
import { TEST_ENV } from "./env.js"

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

// Paths that answer before any database query: the pool points nowhere (tests/env.ts).
describe("requireApiKey without the database", () => {
  let db: Db
  const apps: FastifyInstance[] = []

  async function build(pepper: string | undefined) {
    const app = Fastify({ genReqId: () => randomUUID() })
    app.setErrorHandler(errorHandler)
    registerApiKeyAuth(app, { db, pepper, environment: "live" })
    app.get("/probe", { preHandler: app.requireApiKey("reference:read") }, () => ({ ok: true }))
    await app.ready()
    apps.push(app)
    return app
  }

  beforeAll(() => {
    db = createDb(TEST_ENV.DATABASE_URL)
  })
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()))
    await db.close()
  })

  it("answers 503 when no pepper is configured", async () => {
    const res = await (await build(undefined)).inject({ url: "/probe" })
    expect(res.statusCode).toBe(503)
    expect(res.headers["content-type"]).toContain("application/problem+json")
  })

  it.each([
    [undefined, "API_KEY_MISSING"],
    ["Basic dXNlcjpwYXNz", "API_KEY_MISSING"],
    ["Bearer not-a-key", "API_KEY_INVALID"],
    // A test key on a live server is never looked up.
    [`Bearer ${issueKey(PEPPER, "test").key}`, "API_KEY_INVALID"],
  ])("answers 401 problem details for %s", async (authorization, code) => {
    const app = await build(PEPPER)
    const res = await app.inject({
      url: "/probe",
      headers: authorization === undefined ? {} : { authorization },
    })
    expect(res.statusCode).toBe(401)
    expect(res.headers["www-authenticate"]).toBe('Bearer realm="api"')
    expect(res.json()).toMatchObject({ status: 401, code })
  })
})
