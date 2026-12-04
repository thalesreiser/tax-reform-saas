import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withOffice } from "../../src/db/client.js"
import { apiKeys } from "../../src/db/schema.js"
import { errorHandler } from "../../src/problem.js"
import { MAX_ACTIVE_KEYS_PER_CLIENT, apiKeyRoutes } from "../../src/routes/api-keys.js"
import {
  INSUFFICIENT_PRIVILEGE,
  type TestDatabase,
  createClient,
  createOffice,
  pgErrorCode,
  setupTestDatabase,
} from "./database.js"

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
    cnpj: "TESTAK00000001",
    legalName: "Empresa Chaves Fictícia A",
  })
  clientB = await createClient(db.app, officeB, {
    cnpj: "TESTAK00000002",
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
  await app.register(apiKeyRoutes, {
    db: db.app,
    authenticate: [authenticate],
    pepper: PEPPER,
    environment: "test",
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

async function revokedAt(id: string): Promise<Date | null | undefined> {
  const res = await db.admin.query<{ revoked_at: Date | null }>(
    "select revoked_at from api_keys where id = $1",
    [id],
  )
  return res.rows[0]?.revoked_at
}

describe("API key management", () => {
  it("creates a key, shows it once and stores only its hash", async () => {
    const res = await create(officeA, clientA, {
      name: "ERP de teste",
      scopes: ["calculations:write", "reference:read"],
    })
    expect(res.statusCode).toBe(201)
    expect(res.headers["cache-control"]).toBe("no-store")
    const body = res.json<{ id: string; key: string; prefix: string; status: string }>()
    expect(body.key).toMatch(/^trs_test_[0-9a-f]{12}_/)
    expect(body.key.startsWith(body.prefix)).toBe(true)
    expect(body.status).toBe("active")

    const stored = await db.admin.query("select * from api_keys where id = $1", [body.id])
    expect(JSON.stringify(stored.rows)).not.toContain(body.key.slice(body.prefix.length + 1))

    const list = await app.inject({
      url: `/v1/clients/${clientA}/api-keys`,
      headers: { "x-office": officeA },
    })
    expect(list.statusCode).toBe(200)
    expect(list.body).not.toContain(body.key)
    expect(list.json<{ items: { id: string }[] }>().items.map((k) => k.id)).toContain(body.id)

    const audit = await db.admin.query<{ action: string; metadata: unknown }>(
      "select action, metadata from audit_events where resource_id = $1",
      [body.id],
    )
    expect(audit.rows).toEqual([
      {
        action: "api_key.created",
        metadata: { clientId: clientA, scopes: ["calculations:write", "reference:read"] },
      },
    ])
  })

  it("rejects unknown or repeated scopes", async () => {
    expect((await create(officeA, clientA, { name: "x", scopes: ["admin"] })).statusCode).toBe(400)
    const repeated = { name: "x", scopes: ["xml:write", "xml:write"] }
    expect((await create(officeA, clientA, repeated)).statusCode).toBe(400)
    expect((await create(officeA, clientA, { name: "x", scopes: [] })).statusCode).toBe(400)
  })

  it("does not reach the client of another office", async () => {
    const res = await create(officeA, clientB, { name: "x", scopes: ["reference:read"] })
    expect(res.statusCode).toBe(404)
  })

  it("rotates: the new key works, the old one is revoked", async () => {
    const old = await newKey()
    const res = await app.inject({
      method: "POST",
      url: `/v1/clients/${clientA}/api-keys/${old.id}/rotate`,
      headers: { "x-office": officeA },
    })
    expect(res.statusCode).toBe(201)
    const fresh = res.json<{ id: string; key: string; rotatedFromId: string }>()
    expect(fresh.rotatedFromId).toBe(old.id)
    expect(await revokedAt(fresh.id)).toBeNull()
    expect(await revokedAt(old.id)).not.toBeNull()
  })

  it("revokes: the key stops working and the event is audited", async () => {
    const key = await newKey()
    const url = `/v1/clients/${clientA}/api-keys/${key.id}`
    const del = await app.inject({ method: "DELETE", url, headers: { "x-office": officeA } })
    expect(del.statusCode).toBe(204)
    expect(await revokedAt(key.id)).not.toBeNull()
    const again = await app.inject({ method: "DELETE", url, headers: { "x-office": officeA } })
    expect(again.statusCode).toBe(409)
    const audit = await db.admin.query<{ action: string }>(
      "select action from audit_events where resource_id = $1",
      [key.id],
    )
    expect(audit.rows.map((r) => r.action)).toEqual(["api_key.created", "api_key.revoked"])
  })

  it("limits the active keys per client", async () => {
    const client = await createClient(db.app, officeA, {
      cnpj: "TESTAK00000003",
      legalName: "Empresa Limite Fictícia",
    })
    for (let i = 0; i < MAX_ACTIVE_KEYS_PER_CLIENT; i++) {
      const res = await create(officeA, client, { name: `k${i}`, scopes: ["xml:write"] })
      expect(res.statusCode).toBe(201)
    }
    const over = await create(officeA, client, { name: "over", scopes: ["xml:write"] })
    expect(over.statusCode).toBe(409)
  })
})

describe("api_keys under row-level security", () => {
  it("hides the keys of other offices and forbids changing hashes or deleting", async () => {
    await newKey()
    const rows = await withOffice(db.app, officeB, (tx) => tx.select().from(apiKeys))
    expect(rows).toEqual([])
    const client = await db.connectAsApp()
    try {
      await client.query("begin")
      await client.query("select set_config('app.office_id', $1, true)", [officeA])
      const update = client.query("update api_keys set secret_hash = repeat('0', 64)")
      await expect(update).rejects.toSatisfy((e) => pgErrorCode(e) === INSUFFICIENT_PRIVILEGE)
      await client.query("rollback")
      await client.query("begin")
      await client.query("select set_config('app.office_id', $1, true)", [officeA])
      const del = client.query("delete from api_keys")
      await expect(del).rejects.toSatisfy((e) => pgErrorCode(e) === INSUFFICIENT_PRIVILEGE)
      await client.query("rollback")
    } finally {
      await client.end()
    }
  })

  it("goes away with its client", async () => {
    const client = await createClient(db.app, officeA, {
      cnpj: "TESTAK00000004",
      legalName: "Empresa Removida Fictícia",
    })
    const res = await create(officeA, client, { name: "x", scopes: ["xml:write"] })
    const { id } = res.json<{ id: string }>()
    await db.admin.query("delete from clients where id = $1", [client])
    const left = await db.admin.query("select 1 from api_keys where id = $1", [id])
    expect(left.rowCount).toBe(0)
  })
})
