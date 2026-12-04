import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { registerApiKeyAuth } from "../../src/api-keys/plugin.js"
import { apiRateLimiter } from "../../src/api-keys/rate-limit.js"
import { errorHandler } from "../../src/problem.js"
import { apiKeyRoutes } from "../../src/routes/api-keys.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and a placeholder pepper only.
const PEPPER = "test-pepper-test-pepper-test-pepper-0000"
const LIMITS = { perKeyPerMinute: 3, perOfficePerMinute: 5 }
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let clientA: string
let clientB: string
const owner = randomUUID()

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Limite A")
  officeB = await createOffice(db.app, "Escritório Limite B")
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTRL00000001",
    legalName: "Empresa Limite Fictícia A",
  })
  clientB = await createClient(db.app, officeB, {
    cnpj: "TESTRL00000002",
    legalName: "Empresa Limite Fictícia B",
  })
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    request.office = { id: String(request.headers["x-office"]), role: "owner", userId: owner }
    return Promise.resolve(undefined)
  }
  registerApiKeyAuth(app, {
    db: db.app,
    pepper: PEPPER,
    environment: "test",
    onAuthenticated: apiRateLimiter(db.app, LIMITS),
  })
  await app.register(apiKeyRoutes, {
    db: db.app,
    authenticate: [authenticate],
    pepper: PEPPER,
    environment: "test",
  })
  // Stand-in for a public route (BE-03.3).
  app.get("/probe", { preHandler: app.requireApiKey("reference:read") }, () => ({ ok: true }))
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

async function newKey(office: string, client: string): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: "POST",
    url: `/v1/clients/${client}/api-keys`,
    headers: { "x-office": office },
    payload: { name: "ERP de teste", scopes: ["reference:read"] },
  })
  expect(res.statusCode).toBe(201)
  return res.json<{ id: string; key: string }>()
}

const probe = (key: string) =>
  app.inject({ url: "/probe", headers: { authorization: `Bearer ${key}` } })

/** Sets the key's counter of this minute and the next, so a test never races a window boundary. */
async function fill(office: string, keyId: string, count: number) {
  await db.admin.query(
    `insert into api_usage (office_id, api_key_id, window_start, request_count)
     select $1, $2, w, $3
     from (values (date_trunc('minute', now())), (date_trunc('minute', now()) + interval '1 minute')) as t(w)
     on conflict (api_key_id, window_start) do update set request_count = excluded.request_count`,
    [office, keyId, count],
  )
}

async function metered(keyId: string): Promise<number> {
  const res = await db.admin.query<{ n: number }>(
    "select coalesce(sum(request_count), 0)::int as n from api_usage where api_key_id = $1",
    [keyId],
  )
  return res.rows[0]?.n ?? 0
}

describe("API rate limit and usage metering", () => {
  it("meters each accepted request per key and office", async () => {
    const key = await newKey(officeB, clientB)
    expect((await probe(key.key)).statusCode).toBe(200)
    expect((await probe(key.key)).statusCode).toBe(200)
    expect(await metered(key.id)).toBe(2)
    const rows = await db.admin.query<{ office_id: string }>(
      "select distinct office_id from api_usage where api_key_id = $1",
      [key.id],
    )
    expect(rows.rows).toEqual([{ office_id: officeB }])
  })

  it("answers 429 with Retry-After over the key limit (acceptance criterion)", async () => {
    const key = await newKey(officeA, clientA)
    await fill(officeA, key.id, LIMITS.perKeyPerMinute)
    const before = await metered(key.id)
    const res = await probe(key.key)
    expect(res.statusCode).toBe(429)
    expect(res.headers["content-type"]).toContain("application/problem+json")
    const retryAfter = Number(res.headers["retry-after"])
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    expect(retryAfter).toBeLessThanOrEqual(60)
    expect(res.json()).toMatchObject({ status: 429, code: "RATE_LIMIT_KEY" })
    // A rejected request is not metered.
    expect(await metered(key.id)).toBe(before)
    await db.admin.query("delete from api_usage where api_key_id = $1", [key.id])
  })

  it("answers 429 over the office limit, for any key of the office", async () => {
    const busy = await newKey(officeA, clientA)
    const other = await newKey(officeA, clientA)
    await fill(officeA, busy.id, LIMITS.perOfficePerMinute)
    const res = await probe(other.key)
    expect(res.statusCode).toBe(429)
    expect(res.headers["retry-after"]).toBeDefined()
    expect(res.json()).toMatchObject({ status: 429, code: "RATE_LIMIT_OFFICE" })
    expect(await metered(other.id)).toBe(0)

    // Another office is not affected.
    const keyB = await newKey(officeB, clientB)
    expect((await probe(keyB.key)).statusCode).toBe(200)
    await db.admin.query("delete from api_usage where api_key_id = $1", [busy.id])
  })

  it("keeps usage rows inside their office (row-level security)", async () => {
    const conn = await db.connectAsApp()
    try {
      const res = await conn.query("select count(*)::int as n from api_usage")
      expect(res.rows[0]).toEqual({ n: 0 })
    } finally {
      await conn.end()
    }
  })
})
