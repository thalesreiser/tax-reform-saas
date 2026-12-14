import { randomUUID } from "node:crypto"
import type { ReformEngine, ReformRequest } from "@trs/simulation"
import { dec } from "@trs/tax-legacy"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { errorHandler } from "../../src/problem.js"
import { fiscalProfileRoutes } from "../../src/routes/fiscal-profile.js"
import { simulationRoutes } from "../../src/routes/simulations.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and example values only.
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let clientA: string
const calls: ReformRequest[] = []

/** Fake official engine: fixed CBS/IBS/IS, so the test checks storage, not rates. */
const engine: ReformEngine = {
  calculate: (request) => {
    calls.push(request)
    return Promise.resolve({
      ok: true as const,
      value: {
        cbs: dec("1000.00"),
        ibs: dec("500.00"),
        is: dec("0.00"),
        engineTag: "fake-v1.0.0",
        provisional: request.year > 2026,
        notices: [],
      },
    })
  },
}

const profile = {
  regime: "lucro_presumido",
  regimeConfirmed: true,
  simplesAnnex: "I",
  rbt12: "1200000",
  mainCnae: "4711302",
  uf: "RS",
  municipalityCode: "4314902",
  revenue12m: "1200000",
  payroll12m: "240000",
  salesMix: [
    {
      operationType: "goods",
      ncm: "22021000",
      cst: "000",
      sharePercent: "100",
      cClassTrib: "000001",
      destination: "intrastate",
    },
  ],
  creditablePurchases: [{ category: "energy", amount: "2400" }],
  ratPercent: "1",
  fap: "1",
  fpasCode: "515",
  presumptionActivity: "goods_and_industry",
  accountingProfit12m: "150000",
}

const request = {
  profileVersion: 1,
  scenarios: ["lucro_presumido", "simples_hybrid"],
  fromYear: 2026,
  toYear: 2028,
  label: "Cenário base",
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Simulação A")
  officeB = await createOffice(db.app, "Escritório Simulação B")
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTSM00000001",
    legalName: "Empresa Simulação Fictícia",
  })
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (req: FastifyRequest) => {
    req.office = { id: String(req.headers["x-office"]), role: "owner", userId: randomUUID() }
    return Promise.resolve(undefined)
  }
  await app.register(fiscalProfileRoutes, { db: db.app, authenticate: [authenticate] })
  await app.register(simulationRoutes, { db: db.app, authenticate: [authenticate], engine })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

const call = (office: string, method: "GET" | "POST" | "PUT", path: string, payload?: object) =>
  app.inject({
    method,
    url: `/v1/clients/${clientA}${path}`,
    headers: { "x-office": office, ...(method === "PUT" ? { "if-match": '"0"' } : {}) },
    ...(payload === undefined ? {} : { payload }),
  })

describe("simulations (RF-04 to RF-06)", () => {
  it("answers 422 with the missing fields while the profile is incomplete", async () => {
    const res = await call(officeA, "POST", "/simulations", { ...request, profileVersion: 0 })
    expect(res.statusCode).toBe(422)
    expect(res.json<{ code: string }>().code).toBe("profile_incomplete")
  })

  it("answers 412 when the profile version is stale", async () => {
    expect((await call(officeA, "PUT", "/fiscal-profile", profile)).statusCode).toBe(200)
    const res = await call(officeA, "POST", "/simulations", { ...request, profileVersion: 7 })
    expect(res.statusCode).toBe(412)
  })

  it("runs, stores and reopens a simulation with the same numbers and versions", async () => {
    const res = await call(officeA, "POST", "/simulations", request)
    expect(res.statusCode).toBe(201)
    const created = res.json<{ id: string; status: string; createdAt: string }>()
    expect(created.status).toBe("done")
    expect(calls.map((c) => c.year)).toEqual([2026, 2027, 2028])

    const got = await call(officeA, "GET", `/simulations/${created.id}`)
    expect(got.statusCode).toBe(200)
    const body = got.json<{
      engineTags: string[]
      ruleVersions: string[]
      provisional: boolean
      result: { scenarios: { scenario: string; status: string; years: { total: string }[] }[] }
    }>()
    expect(body.engineTags).toEqual(["fake-v1.0.0"])
    expect(body.ruleVersions.length).toBeGreaterThan(0)
    expect(body.provisional).toBe(true)
    const [hybrid, presumido] = body.result.scenarios // form order of the scenarios
    expect(presumido?.status).toBe("computed")
    expect(presumido?.years).toHaveLength(3)
    expect(typeof presumido?.years[0]?.total).toBe("string")
    expect(hybrid).toMatchObject({ scenario: "simples_hybrid", status: "pending-decision" })
    const stored = got.json<{ result: { resultFormatVersion: number } }>().result
    expect(stored.resultFormatVersion).toBe(2)

    const again = await call(officeA, "GET", `/simulations/${created.id}`)
    expect(again.json()).toEqual(got.json())
  })

  it("lists and compares stored simulations", async () => {
    const second = await call(officeA, "POST", "/simulations", { ...request, label: null })
    const list = await call(officeA, "GET", "/simulations")
    const items = list.json<{ items: { id: string }[] }>().items
    expect(items).toHaveLength(2)
    expect(items[0]?.id).toBe(second.json<{ id: string }>().id)

    const ids = items.map((i) => i.id).join(",")
    const cmp = await call(officeA, "GET", `/simulations/compare?ids=${ids}`)
    expect(cmp.statusCode).toBe(200)
    const rows = cmp.json<{
      rows: { scenario: string; year: number; totals: string[]; statuses: string[] }[]
    }>().rows
    expect(rows.map((r) => r.year)).toEqual([2026, 2027, 2028])
    expect(rows.every((r) => r.scenario === "lucro_presumido" && r.totals[0] === r.totals[1])).toBe(
      true,
    )
    expect(rows.every((r) => r.statuses.every((s) => s === "computed"))).toBe(true)
  })

  it("hides another office's client and simulations (forced RLS)", async () => {
    expect((await call(officeB, "GET", "/simulations")).statusCode).toBe(404)
    const rows = await db.admin.query<{ n: number }>(
      "select count(*)::int as n from simulations where client_id = $1",
      [clientA],
    )
    expect(rows.rows[0]?.n).toBe(2)
    const res = await call(officeB, "POST", "/simulations", request)
    expect(res.statusCode).toBe(404)
  })
})
