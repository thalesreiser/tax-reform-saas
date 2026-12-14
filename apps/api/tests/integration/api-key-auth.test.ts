import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { currentApiKey, registerApiKeyAuth } from "../../src/api-keys/plugin.js"
import { withOffice } from "../../src/db/client.js"
import { clients } from "../../src/db/schema.js"
import { errorHandler } from "../../src/problem.js"
import { apiKeyRoutes } from "../../src/routes/api-keys.js"
import { clientLoader, meRoutes } from "../../src/routes/me.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and a placeholder pepper only.
const PEPPER = "test-pepper-test-pepper-test-pepper-0000"
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let clientA: string
let clientB: string
const owner = randomUUID()

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Chaves A")
  officeB = await createOffice(db.app, "Escritório Chaves B")
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTAB00000001",
    legalName: "Empresa Chaves Fictícia A",
  })
  clientB = await createClient(db.app, officeB, {
    cnpj: "TESTAB00000002",
    legalName: "Empresa Chaves Fictícia B",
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
  registerApiKeyAuth(app, { db: db.app, pepper: PEPPER, environment: "test" })
  await app.register(apiKeyRoutes, {
    db: db.app,
    authenticate: [authenticate],
    pepper: PEPPER,
    environment: "test",
  })
  // Stand-in for a public route (BE-03.3): echoes what the key resolved to, read under RLS.
  app.get("/probe", { preHandler: app.requireApiKey("reference:read") }, async (request) => {
    const key = currentApiKey(request)
    const visible = await withOffice(db.app, key.officeId, (tx) =>
      tx.select({ id: clients.id }).from(clients),
    )
    return { ...key, visible: visible.map((c) => c.id) }
  })
  await app.register(meRoutes, {
    prefix: "/v1/me",
    authenticate: [app.requireApiKey()],
    loadClient: clientLoader(db.app),
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

function create(office: string, client: string, payload: object) {
  return app.inject({
    method: "POST",
    url: `/v1/clients/${client}/api-keys`,
    headers: { "x-office": office },
    payload,
  })
}

async function newKey(scopes = ["reference:read"]): Promise<{ id: string; key: string }> {
  const res = await create(officeA, clientA, { name: "ERP de teste", scopes })
  expect(res.statusCode).toBe(201)
  return res.json<{ id: string; key: string }>()
}

const probe = (key: string) =>
  app.inject({ url: "/probe", headers: { authorization: `Bearer ${key}` } })

describe("Bearer authentication", () => {
  it("resolves office, client and scopes and scopes reads to the office", async () => {
    const key = await newKey()
    const res = await probe(key.key)
    expect(res.statusCode).toBe(200)
    const body = res.json<{ officeId: string; clientId: string; visible: string[] }>()
    expect(body).toMatchObject({ officeId: officeA, clientId: clientA, scopes: ["reference:read"] })
    expect(body.visible).toContain(clientA)
    expect(body.visible).not.toContain(clientB)

    const used = await db.admin.query<{ last_used_at: Date | null }>(
      "select last_used_at from api_keys where id = $1",
      [key.id],
    )
    expect(used.rows[0]?.last_used_at).not.toBeNull()
  })

  it("answers 401 for a revoked key (acceptance criterion)", async () => {
    const key = await newKey()
    expect((await probe(key.key)).statusCode).toBe(200)
    const del = await app.inject({
      method: "DELETE",
      url: `/v1/clients/${clientA}/api-keys/${key.id}`,
      headers: { "x-office": officeA },
    })
    expect(del.statusCode).toBe(204)
    const res = await probe(key.key)
    expect(res.statusCode).toBe(401)
    expect(res.headers["content-type"]).toContain("application/problem+json")
    expect(res.json()).toMatchObject({ status: 401, code: "API_KEY_REVOKED" })
  })

  it("accepts the rotated key and rejects the replaced one", async () => {
    const old = await newKey()
    const res = await app.inject({
      method: "POST",
      url: `/v1/clients/${clientA}/api-keys/${old.id}/rotate`,
      headers: { "x-office": officeA },
    })
    const fresh = res.json<{ key: string }>()
    expect((await probe(fresh.key)).statusCode).toBe(200)
    expect((await probe(old.key)).json()).toMatchObject({ status: 401, code: "API_KEY_REVOKED" })
  })

  it("answers 403 without the scope", async () => {
    const key = await newKey(["xml:write"])
    expect((await probe(key.key)).json()).toMatchObject({ status: 403, code: "API_KEY_SCOPE" })
  })

  it("GET /v1/me accepts a key of any scope and shows its own client only", async () => {
    const key = await newKey(["xml:write"])
    const res = await app.inject({
      method: "GET",
      url: "/v1/me",
      headers: { authorization: `Bearer ${key.key}` },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      key: { prefix: key.key.slice(0, 21), environment: "test", scopes: ["xml:write"] },
      client: { name: "Empresa Chaves Fictícia A", cnpjMasked: "TE.***.***/****-01" },
    })
    const none = await app.inject({ method: "GET", url: "/v1/me" })
    expect(none.statusCode).toBe(401)
  })

  it("answers 401 for a wrong secret with a valid lookup id", async () => {
    const key = await newKey()
    const tampered = key.key.slice(0, -1) + (key.key.endsWith("A") ? "B" : "A")
    expect((await probe(tampered)).json()).toMatchObject({ status: 401, code: "API_KEY_INVALID" })
  })

  it("answers 401 for an expired key", async () => {
    const key = await newKey()
    await db.admin.query(
      "update api_keys set expires_at = now() - interval '1 second' where id = $1",
      [key.id],
    )
    expect((await probe(key.key)).json()).toMatchObject({ status: 401, code: "API_KEY_EXPIRED" })
  })
})
