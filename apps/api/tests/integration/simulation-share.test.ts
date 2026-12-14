import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withOffice } from "../../src/db/client.js"
import { simulations } from "../../src/db/schema.js"
import { errorHandler } from "../../src/problem.js"
import { hashShareToken, simulationShareRoutes } from "../../src/routes/simulation-share.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and example values only.
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let clientA: string
let doneId: string
let failedId: string

async function insertSimulation(status: "done" | "failed"): Promise<string> {
  const [row] = await withOffice(db.app, officeA, (tx) =>
    tx
      .insert(simulations)
      .values({
        officeId: officeA,
        clientId: clientA,
        profileVersion: 1,
        scenarios: ["lucro_presumido"],
        fromYear: 2026,
        toYear: 2027,
        label: "Cenário base",
        status,
        result:
          status === "done"
            ? {
                scenarios: [
                  { scenario: "lucro_presumido", status: "computed", years: [{ year: 2026 }] },
                ],
                notices: [],
              }
            : null,
        engineTags: ["fake-v1.0.0"],
        ruleVersions: ["2026-01-01"],
        provisional: true,
      })
      .returning({ id: simulations.id }),
  )
  if (row === undefined) throw new Error("Simulation was not created.")
  return row.id
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Link A")
  officeB = await createOffice(db.app, "Escritório Link B")
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTSH00000001",
    legalName: "Empresa Link Fictícia",
  })
  doneId = await insertSimulation("done")
  failedId = await insertSimulation("failed")
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (req: FastifyRequest) => {
    req.office = { id: String(req.headers["x-office"]), role: "owner", userId: randomUUID() }
    return Promise.resolve(undefined)
  }
  await app.register(simulationShareRoutes, { db: db.app, authenticate: [authenticate] })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

const links = (office: string, simulationId: string, method: "GET" | "POST", payload?: object) =>
  app.inject({
    method,
    url: `/v1/clients/${clientA}/simulations/${simulationId}/share-links`,
    headers: { "x-office": office },
    ...(payload === undefined ? {} : { payload }),
  })
const open = (token: string) =>
  app.inject({ method: "GET", url: `/v1/shared/simulations/${token}` })

interface Created {
  id: string
  token: string
  status: string
  expiresAt: string
}

describe("simulation share links (RF-09)", () => {
  it("creates a link whose token opens only the simulation result, without login", async () => {
    const res = await links(officeA, doneId, "POST", {})
    expect(res.statusCode).toBe(201)
    expect(res.headers["cache-control"]).toBe("no-store")
    const created = res.json<Created>()
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(created.status).toBe("active")
    const days = (Date.parse(created.expiresAt) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(6.9)
    expect(days).toBeLessThanOrEqual(7)

    const stored = await db.admin.query<{ token_hash: string }>(
      "select token_hash from simulation_share_links where id = $1",
      [created.id],
    )
    expect(stored.rows[0]?.token_hash).toBe(hashShareToken(created.token))

    const view = await open(created.token)
    expect(view.statusCode).toBe(200)
    expect(view.headers["cache-control"]).toBe("no-store")
    expect(view.headers["referrer-policy"]).toBe("no-referrer")
    const body = view.json<Record<string, unknown>>()
    expect(Object.keys(body).sort()).toEqual(
      [
        "createdAt",
        "engineTags",
        "expiresAt",
        "fromYear",
        "label",
        "provisional",
        "result",
        "ruleVersions",
        "scenarios",
        "toYear",
      ].sort(),
    )
    expect(JSON.stringify(body)).not.toContain(clientA)
    expect(JSON.stringify(body)).not.toContain(officeA)
  })

  it("lists the links of a simulation without tokens and audits creation", async () => {
    const res = await links(officeA, doneId, "GET")
    expect(res.statusCode).toBe(200)
    const items = res.json<{ items: Record<string, unknown>[] }>().items
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((i) => !("token" in i))).toBe(true)
    const audit = await db.admin.query(
      "select 1 from audit_events where action = 'simulation.share_link_created' and office_id = $1",
      [officeA],
    )
    expect(audit.rowCount).toBeGreaterThan(0)
  })

  it("rejects an expiry above the maximum and a failed simulation", async () => {
    expect((await links(officeA, doneId, "POST", { expiresInDays: 31 })).statusCode).toBe(400)
    expect((await links(officeA, failedId, "POST", {})).statusCode).toBe(409)
  })

  it("no longer opens an expired link (acceptance criterion)", async () => {
    const created = (await links(officeA, doneId, "POST", { expiresInDays: 1 })).json<Created>()
    await db.admin.query(
      "update simulation_share_links set created_at = now() - interval '2 days', expires_at = now() - interval '1 second' where id = $1",
      [created.id],
    )
    const view = await open(created.token)
    expect(view.statusCode).toBe(404)
    expect(view.json<{ code?: string }>()).not.toHaveProperty("result")
  })

  it("no longer opens a revoked link, and a second revocation is a conflict", async () => {
    const created = (await links(officeA, doneId, "POST", {})).json<Created>()
    const url = `/v1/clients/${clientA}/simulations/${doneId}/share-links/${created.id}`
    const del = await app.inject({ method: "DELETE", url, headers: { "x-office": officeA } })
    expect(del.statusCode).toBe(204)
    expect((await open(created.token)).statusCode).toBe(404)
    const again = await app.inject({ method: "DELETE", url, headers: { "x-office": officeA } })
    expect(again.statusCode).toBe(409)
  })

  it("answers 404 for an unknown or malformed token", async () => {
    expect((await open("A".repeat(43))).statusCode).toBe(404)
    expect((await open("short")).statusCode).toBe(404)
  })

  it("hides another office's simulation and links (forced RLS)", async () => {
    expect((await links(officeB, doneId, "POST", {})).statusCode).toBe(404)
    expect((await links(officeB, doneId, "GET")).statusCode).toBe(404)
    const raw = await db.connectAsApp()
    try {
      const rows = await raw.query("select * from simulation_share_links")
      expect(rows.rowCount).toBe(0)
    } finally {
      await raw.end()
    }
  })
})
