import { randomBytes, randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MemoryStorage, officeBucket } from "../../src/dashboard/storage.js"
import { withOffice } from "../../src/db/client.js"
import {
  apiKeys,
  apiUsage,
  dashboardClientMappings,
  dashboardUploads,
} from "../../src/db/schema.js"
import { errorHandler } from "../../src/problem.js"
import { clientDataRoutes } from "../../src/routes/client-data.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies and generated test CNPJs only (BE-05.1, RF-19).
let db: TestDatabase
let app: FastifyInstance
const storage = new MemoryStorage()
const user = randomUUID()
let officeA: string
let officeB: string

const CNPJ_A = "TESTLG00000001"

/** A client with rows in the cascading tables and one file in Storage. */
async function seedClient(officeId: string, cnpj: string) {
  const clientId = await createClient(db.app, officeId, {
    cnpj,
    legalName: "Empresa LGPD Fictícia",
  })
  const uploadId = randomUUID()
  const path = `${clientId}/${uploadId}.csv`
  await storage.put(officeBucket(officeId), path, Buffer.from("data;valor\n"), "text/csv")
  const keyId = await withOffice(db.app, officeId, async (tx) => {
    await tx.insert(dashboardClientMappings).values({ clientId, officeId, config: { a: "b" } })
    await tx.insert(dashboardUploads).values({
      id: uploadId,
      officeId,
      clientId,
      storagePath: path,
      originalFilename: "extrato.csv",
      sizeBytes: 11,
      retainUntil: new Date(Date.now() + 86_400_000),
    })
    const [key] = await tx
      .insert(apiKeys)
      .values({
        officeId,
        clientId,
        name: "ERP fictício",
        environment: "test",
        lookupId: randomBytes(6).toString("hex"),
        secretHash: "ab".repeat(32),
        scopes: ["calculations:write"],
      })
      .returning({ id: apiKeys.id })
    if (key === undefined) throw new Error("Key was not created.")
    await tx
      .insert(apiUsage)
      .values({ officeId, apiKeyId: key.id, windowStart: new Date(), requestCount: 3 })
    return key.id
  })
  return { clientId, path, keyId }
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório LGPD A")
  officeB = await createOffice(db.app, "Escritório LGPD B")
  storage.createBucket(officeBucket(officeA))
  storage.createBucket(officeBucket(officeB))
  app = Fastify({ genReqId: () => randomUUID(), logger: { level: "error" } })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    const role = request.headers["x-role"] === "accountant" ? "accountant" : "owner"
    request.office = { id: String(request.headers["x-office"]), role, userId: user }
    return Promise.resolve(undefined)
  }
  await app.register(clientDataRoutes, { db: db.app, storage, authenticate: [authenticate] })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

const count = async (table: string, column: string, id: string) => {
  const result = await db.admin.query(
    `select count(*)::int as n from ${table} where ${column} = $1`,
    [id],
  )
  return (result.rows[0] as { n: number }).n
}

describe("GET /v1/clients/:id/export", () => {
  it("returns every table of the client, without key secrets", async () => {
    const { clientId, keyId } = await seedClient(officeA, CNPJ_A)
    const res = await app.inject({
      method: "GET",
      url: `/v1/clients/${clientId}/export`,
      headers: { "x-office": officeA },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers["content-disposition"]).toContain("attachment")
    const body = res.json<Record<string, unknown> & { tables: Record<string, unknown[]> }>()
    expect(body.formatVersion).toBe(1)
    expect(body.tables.clients).toHaveLength(1)
    expect(body.tables.dashboard_uploads).toHaveLength(1)
    expect(body.tables.dashboard_client_mappings).toHaveLength(1)
    expect(body.tables.api_keys).toHaveLength(1)
    expect(body.tables.api_usage).toHaveLength(1)
    expect(body.tables.simulations).toEqual([])
    expect(JSON.stringify(body)).not.toContain("ab".repeat(32))
    expect(JSON.stringify(body.tables.api_keys)).toContain(keyId)
    expect(body.files).toEqual([
      expect.objectContaining({ originalFilename: "extrato.csv", sizeBytes: 11 }),
    ])
  })

  it("is for owners only and never crosses offices", async () => {
    const { clientId } = await seedClient(officeA, "TESTLG00000002")
    const asAccountant = await app.inject({
      method: "GET",
      url: `/v1/clients/${clientId}/export`,
      headers: { "x-office": officeA, "x-role": "accountant" },
    })
    expect(asAccountant.statusCode).toBe(403)
    const otherOffice = await app.inject({
      method: "GET",
      url: `/v1/clients/${clientId}/export`,
      headers: { "x-office": officeB },
    })
    expect(otherOffice.statusCode).toBe(404)
  })
})

describe("POST /v1/clients/:id/erasure", () => {
  it("deletes all rows and files of the client and keeps a clean audit event", async () => {
    const target = await seedClient(officeA, "TESTLG00000003")
    // Same CNPJ in another office, and a sibling client in the same office: both untouched.
    const otherOffice = await seedClient(officeB, "TESTLG00000003")
    const sibling = await seedClient(officeA, "TESTLG00000004")

    const res = await app.inject({
      method: "POST",
      url: `/v1/clients/${target.clientId}/erasure`,
      headers: { "x-office": officeA },
      payload: { confirmCnpj: "TESTLG00000003" },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ clientId: target.clientId, storageObjects: 1 })

    for (const [table, column] of [
      ["clients", "id"],
      ["dashboard_uploads", "client_id"],
      ["dashboard_client_mappings", "client_id"],
      ["api_keys", "client_id"],
    ] as const) {
      expect(await count(table, column, target.clientId)).toBe(0)
      expect(await count(table, column, otherOffice.clientId)).toBe(1)
      expect(await count(table, column, sibling.clientId)).toBe(1)
    }
    expect(await count("api_usage", "api_key_id", target.keyId)).toBe(0)
    expect(await count("api_usage", "api_key_id", otherOffice.keyId)).toBe(1)
    expect(storage.buckets.get(officeBucket(officeA))?.has(target.path)).toBe(false)
    expect(storage.buckets.get(officeBucket(officeA))?.has(sibling.path)).toBe(true)
    expect(storage.buckets.get(officeBucket(officeB))?.has(otherOffice.path)).toBe(true)

    const audit = await db.admin.query(
      `select office_id, actor_role, metadata from audit_events
       where resource_id = $1 and action = 'client.deleted'`,
      [target.clientId],
    )
    expect(audit.rows).toEqual([
      { office_id: officeA, actor_role: "owner", metadata: { mode: "erasure", storageObjects: 1 } },
    ])
  })

  it("asks for the client's CNPJ as confirmation", async () => {
    const { clientId } = await seedClient(officeA, "TESTLG00000005")
    const res = await app.inject({
      method: "POST",
      url: `/v1/clients/${clientId}/erasure`,
      headers: { "x-office": officeA },
      payload: { confirmCnpj: "TESTLG00000009" },
    })
    expect(res.statusCode).toBe(422)
    expect(await count("clients", "id", clientId)).toBe(1)
  })

  it("is for owners only and never crosses offices", async () => {
    const { clientId } = await seedClient(officeA, "TESTLG00000006")
    const payload = { confirmCnpj: "TESTLG00000006" }
    const asAccountant = await app.inject({
      method: "POST",
      url: `/v1/clients/${clientId}/erasure`,
      headers: { "x-office": officeA, "x-role": "accountant" },
      payload,
    })
    expect(asAccountant.statusCode).toBe(403)
    const otherOffice = await app.inject({
      method: "POST",
      url: `/v1/clients/${clientId}/erasure`,
      headers: { "x-office": officeB },
      payload,
    })
    expect(otherOffice.statusCode).toBe(404)
    expect(await count("clients", "id", clientId)).toBe(1)
  })
})
