import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { hashKey } from "../../src/api-keys/key.js"
import { errorHandler } from "../../src/problem.js"
import {
  MAX_ACTIVE_TOKENS_PER_OFFICE,
  connectorTokenRoutes,
} from "../../src/routes/connector-tokens.js"
import { type TestDatabase, createOffice, setupTestDatabase } from "./database.js"

// Fictional offices and a placeholder pepper only.
const PEPPER = "test-pepper-test-pepper-test-pepper-0000"
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let officeFull: string

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Conector A")
  officeB = await createOffice(db.app, "Escritório Conector B")
  officeFull = await createOffice(db.app, "Escritório Conector Cheio")
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    const role = request.headers["x-role"] === "accountant" ? "accountant" : "owner"
    request.office = { id: String(request.headers["x-office"]), role, userId: randomUUID() }
    return Promise.resolve(undefined)
  }
  await app.register(connectorTokenRoutes, {
    db: db.app,
    authenticate: [authenticate],
    pepper: PEPPER,
    minimumVersion: "1.2.0",
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

interface Code {
  id: string
  code: string
  expiresAt: string
  replacesTokenId: string | null
}
interface Paired {
  tokenId: string
  token: string
  expiresAt: string
}
interface Token {
  id: string
  status: string
  prefix: string
  connectorVersion: string
  rotatedFromId: string | null
}

const office = (id: string, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
  app.inject({
    method,
    url: `/v1/office/connector-tokens${url}`,
    headers: { "x-office": id },
    ...(payload === undefined ? {} : { payload }),
  })
const newCode = async (id: string) =>
  (await office(id, "POST", "/pairing-codes", { name: "Servidor do escritório" })).json<Code>()
const pair = (code: string, connectorVersion = "1.2.0") =>
  app.inject({ method: "POST", url: "/v1/connector/pair", payload: { code, connectorVersion } })
const list = async (id: string) => (await office(id, "GET", "")).json<{ items: Token[] }>().items

describe("connector tokens (DOM-03.1)", () => {
  it("exchanges a pairing code once for a token stored only as an HMAC", async () => {
    const res = await office(officeA, "POST", "/pairing-codes", { name: "Servidor" })
    expect(res.statusCode).toBe(201)
    expect(res.headers["cache-control"]).toBe("no-store")
    const code = res.json<Code>()
    const minutes = (Date.parse(code.expiresAt) - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(9.9)
    expect(minutes).toBeLessThanOrEqual(10)

    const paired = await pair(code.code.toLowerCase())
    expect(paired.statusCode).toBe(201)
    const body = paired.json<Paired>()
    expect(body.token).toMatch(/^trsc_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/)
    const stored = await db.admin.query<{ secret_hash: string; connector_version: string }>(
      "select secret_hash, connector_version from connector_tokens where id = $1",
      [body.tokenId],
    )
    expect(stored.rows[0]).toEqual({
      secret_hash: hashKey(PEPPER, body.token),
      connector_version: "1.2.0",
    })
    const codes = await db.admin.query<{ code_hash: string }>(
      "select code_hash from connector_pairing_codes where id = $1",
      [code.id],
    )
    expect(codes.rows[0]?.code_hash).not.toContain(code.code)

    expect((await pair(code.code)).statusCode).toBe(404)
    const items = await list(officeA)
    expect(items.map((t) => t.id)).toContain(body.tokenId)
    expect(items.every((t) => !("token" in t))).toBe(true)
    const audit = await db.admin.query<{ action: string }>(
      "select action from audit_events where office_id = $1 and action::text like 'connector.%'",
      [officeA],
    )
    expect(audit.rows.map((r) => r.action).sort()).toEqual([
      "connector.pairing_code_created",
      "connector.token_paired",
    ])
  })

  it("refuses an expired code, an unknown code and an old connector version", async () => {
    const code = await newCode(officeA)
    expect((await pair(code.code, "1.1.9")).statusCode).toBe(426)
    await db.admin.query(
      "update connector_pairing_codes set created_at = now() - interval '1 hour', expires_at = now() - interval '1 second' where id = $1",
      [code.id],
    )
    expect((await pair(code.code)).statusCode).toBe(404)
    expect((await pair("00000-00000")).statusCode).toBe(404)
    expect((await pair("not a code")).statusCode).toBe(404)
    expect((await pair(code.code, "latest")).statusCode).toBe(400)
  })

  it("reports the minimum version", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/connector/version" })
    expect(res.json()).toEqual({ minimumVersion: "1.2.0" })
  })

  it("rotates: the old token works until the new code is exchanged, then is revoked", async () => {
    const first = (await pair((await newCode(officeA)).code)).json<Paired>()
    const rotation = await office(officeA, "POST", `/${first.tokenId}/rotate`)
    expect(rotation.statusCode).toBe(201)
    const code = rotation.json<Code>()
    expect(code.replacesTokenId).toBe(first.tokenId)
    const before = await list(officeA)
    expect(before.find((t) => t.id === first.tokenId)?.status).toBe("active")

    const second = (await pair(code.code, "1.3.0")).json<Paired>()
    const items = await list(officeA)
    expect(items.find((t) => t.id === first.tokenId)?.status).toBe("revoked")
    const replacement = items.find((t) => t.id === second.tokenId)
    expect(replacement).toMatchObject({ status: "active", rotatedFromId: first.tokenId })
  })

  it("revokes a token once; a pending rotation of a revoked token cannot be exchanged", async () => {
    const paired = (await pair((await newCode(officeA)).code)).json<Paired>()
    const code = (await office(officeA, "POST", `/${paired.tokenId}/rotate`)).json<Code>()
    expect((await office(officeA, "DELETE", `/${paired.tokenId}`)).statusCode).toBe(204)
    expect((await office(officeA, "DELETE", `/${paired.tokenId}`)).statusCode).toBe(409)
    expect((await pair(code.code)).statusCode).toBe(409)
    // The failed exchange rolled back: the code is still unused.
    const unused = await db.admin.query(
      "select 1 from connector_pairing_codes where id = $1 and used_at is null",
      [code.id],
    )
    expect(unused.rowCount).toBe(1)
  })

  it("limits active tokens per office", async () => {
    for (let i = 0; i < MAX_ACTIVE_TOKENS_PER_OFFICE; i++) {
      expect((await pair((await newCode(officeFull)).code)).statusCode).toBe(201)
    }
    const res = await office(officeFull, "POST", "/pairing-codes", { name: "Mais um" })
    expect(res.statusCode).toBe(409)
  })

  it("is for owners only", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/office/connector-tokens/pairing-codes",
      headers: { "x-office": officeA, "x-role": "accountant" },
      payload: { name: "Servidor" },
    })
    expect(res.statusCode).toBe(403)
  })

  it("hides another office's tokens and codes (forced RLS)", async () => {
    const [token] = await list(officeA)
    expect(token).toBeDefined()
    expect(await list(officeB)).toEqual([])
    expect((await office(officeB, "DELETE", `/${token?.id ?? ""}`)).statusCode).toBe(404)
    expect((await office(officeB, "POST", `/${token?.id ?? ""}/rotate`)).statusCode).toBe(404)
    const raw = await db.connectAsApp()
    try {
      expect((await raw.query("select * from connector_tokens")).rowCount).toBe(0)
      expect((await raw.query("select * from connector_pairing_codes")).rowCount).toBe(0)
    } finally {
      await raw.end()
    }
  })
})
