import type { EngineError } from "@trs/engine-client"
import { dec } from "@trs/tax-legacy"
import Fastify, { type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterEach, describe, expect, it, vi } from "vitest"
import { errorHandler } from "../src/problem.js"
import type { ClientDefaults } from "../src/routes/calculations.js"
import { type XmlEngine, xmlRoutes } from "../src/routes/xml.js"

// Fictional client of a fictional office; no real fiscal data.
const KEY = {
  keyId: "00000000-0000-4000-8000-000000000001",
  officeId: "00000000-0000-4000-8000-000000000002",
  clientId: "00000000-0000-4000-8000-000000000003",
  scopes: ["xml:write" as const],
}
const PROFILE: ClientDefaults = {
  regime: "lucro_presumido",
  uf: "RS",
  municipalityCode: "4314902",
}
const invoice = {
  issuedAt: "2027-01-15T10:00:00-03:00",
  documentType: "nfe",
  items: [{ ncm: "24021000", cst: "000", cClassTrib: "000001", taxBase: "100.50" }],
}
const XML = "<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></IBSCBS>"
const ROC = {
  objetos: [{ nObj: 1, tribCalc: { IBSCBS: { CST: "000", gIBSCBS: { vBC: dec("100.50") } } } }],
}

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const fail = (error: EngineError) => Promise.resolve({ ok: false as const, error })

function fakeEngine(overrides: Partial<XmlEngine> = {}) {
  return {
    getVersion: vi.fn(() => ok({ versaoApp: "1.7.2", versaoDb: "V0073" })),
    calculateRegimeGeral: vi.fn(() => ok(ROC)),
    generateXml: vi.fn(() => ok(XML)),
    validateXml: vi.fn(() => ok(true)),
    ...overrides,
  } as unknown as XmlEngine & Record<keyof XmlEngine, ReturnType<typeof vi.fn>>
}

let closeApp: (() => Promise<unknown>) | undefined
afterEach(async () => {
  await closeApp?.()
  closeApp = undefined
})

async function start(engine?: XmlEngine, profile: ClientDefaults | null = PROFILE) {
  const app = Fastify()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("apiKey", null)
  const authenticate = vi.fn((request: FastifyRequest) => {
    request.apiKey = KEY
    return Promise.resolve(undefined)
  })
  await app.register(xmlRoutes, {
    prefix: "/v1/xml",
    authenticate: [authenticate],
    loadDefaults: vi.fn(() => Promise.resolve(profile)),
    timeoutMs: 1000,
    ...(engine === undefined ? {} : { engine }),
  })
  await app.ready()
  closeApp = () => app.close()
  return { app, authenticate }
}

type App = Awaited<ReturnType<typeof start>>["app"]
const post = (app: App, path: string, payload: unknown) =>
  app.inject({ method: "POST", url: `/v1/xml/${path}`, payload: payload as object })

describe("POST /v1/xml/generate", () => {
  it("calculates, generates and validates the group through the official engine", async () => {
    const engine = fakeEngine()
    const { app, authenticate } = await start(engine)
    const res = await post(app, "generate", invoice)

    expect(res.statusCode).toBe(200)
    expect(authenticate).toHaveBeenCalledOnce()
    expect(res.json()).toEqual({
      engine: { name: "calculadora-rtc-regime-regular", version: "1.7.2" },
      dataVersion: "V0073",
      documentType: "nfe",
      estimate: true,
      xml: XML,
      validation: { valid: true },
    })
    expect(engine.calculateRegimeGeral.mock.calls[0]?.[0]).toMatchObject({
      uf: "RS",
      municipio: 4314902,
    })
    expect(engine.generateXml).toHaveBeenCalledWith(ROC, "nfe")
    expect(engine.validateXml).toHaveBeenCalledWith(XML, "nfe", "grupo")
  })

  it("reports the engine's XSD errors when the generated group is not valid", async () => {
    const engine = fakeEngine({
      validateXml: vi.fn(() =>
        fail({
          kind: "problem",
          status: 422,
          errors: [{ code: "VAL-100", pointer: "/IBSCBS/CST", detail: "bad CST" }],
        }),
      ),
    })
    const { app } = await start(engine)
    const res = await post(app, "generate", { ...invoice, documentType: "nfse" })

    expect(res.statusCode).toBe(200)
    expect(res.json<{ validation: unknown }>().validation).toEqual({
      valid: false,
      errors: [{ code: "VAL-100", pointer: "/IBSCBS/CST", detail: "bad CST" }],
    })
  })

  it("answers 422 before calling the engine when the client cannot be calculated", async () => {
    const engine = fakeEngine()
    for (const [profile, code] of [
      [null, "REGIME_MISSING"],
      [{ ...PROFILE, regime: "simples_nacional" }, "REGIME_NOT_SUPPORTED"],
      [{ ...PROFILE, municipalityCode: null }, "LOCATION_MISSING"],
      [{ ...PROFILE, uf: "SP" }, "LOCATION_MISMATCH"],
    ] as const) {
      const { app } = await start(engine, profile)
      const res = await post(app, "generate", invoice)
      expect(res.statusCode).toBe(422)
      expect(res.json<{ code: string }>().code).toBe(code)
      await closeApp?.()
      closeApp = undefined
    }
    expect(engine.calculateRegimeGeral).not.toHaveBeenCalled()
  })

  it("rejects unknown document types and invalid invoices", async () => {
    const { app } = await start(fakeEngine())
    expect((await post(app, "generate", { ...invoice, documentType: "cte" })).statusCode).toBe(400)
    expect((await post(app, "generate", { ...invoice, items: [] })).statusCode).toBe(400)
  })

  it("maps engine rejections and outages like /v1/calculations", async () => {
    const cases: [EngineError, number][] = [
      [{ kind: "problem", status: 422, code: "CAL-001", errors: [] }, 422],
      [{ kind: "http", status: 500 }, 502],
      [{ kind: "network", message: "refused" }, 502],
      [{ kind: "timeout", timeoutMs: 1000 }, 504],
    ]
    for (const [error, status] of cases) {
      const { app } = await start(fakeEngine({ generateXml: vi.fn(() => fail(error)) }))
      const res = await post(app, "generate", invoice)
      expect(res.statusCode).toBe(status)
      expect(res.headers["content-type"]).toContain("application/problem+json")
      await closeApp?.()
      closeApp = undefined
    }
  })

  it("answers 503 without an engine", async () => {
    const { app } = await start()
    expect((await post(app, "generate", invoice)).statusCode).toBe(503)
  })
})

describe("POST /v1/xml/validate", () => {
  it("validates a group by default and an invoice when asked", async () => {
    const engine = fakeEngine()
    const { app } = await start(engine)

    const group = await post(app, "validate", { documentType: "nfe", xml: XML })
    expect(group.statusCode).toBe(200)
    expect(group.json()).toEqual({ valid: true })
    expect(engine.validateXml).toHaveBeenLastCalledWith(XML, "nfe", "grupo")

    await post(app, "validate", { documentType: "nfce", subtype: "invoice", xml: "<NFe/>" })
    expect(engine.validateXml).toHaveBeenLastCalledWith("<NFe/>", "nfce", "nota")
  })

  it("answers valid false with the engine's detail when the XML fails the XSD", async () => {
    const engine = fakeEngine({
      validateXml: vi.fn(() =>
        fail({ kind: "problem", status: 400, detail: "not well-formed", errors: [] }),
      ),
    })
    const { app } = await start(engine)
    const res = await post(app, "validate", { documentType: "nfe", xml: "<IBSCBS>" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ valid: false, errors: [{ detail: "not well-formed" }] })
  })

  it("answers 504 when the engine times out and 400 for an empty XML", async () => {
    const engine = fakeEngine({
      validateXml: vi.fn(() => fail({ kind: "timeout", timeoutMs: 1000 })),
    })
    const { app } = await start(engine)
    expect((await post(app, "validate", { documentType: "nfe", xml: XML })).statusCode).toBe(504)
    expect((await post(app, "validate", { documentType: "nfe", xml: "" })).statusCode).toBe(400)
  })
})
