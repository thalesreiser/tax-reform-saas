import type { EngineError } from "@trs/engine-client"
import { dec } from "@trs/tax-legacy"
import Fastify, { type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toEngineInput } from "../src/calculations/invoice.js"
import { errorHandler } from "../src/problem.js"
import {
  type CalculationEngine,
  type ClientDefaults,
  calculationRoutes,
} from "../src/routes/calculations.js"

// Fictional client of a fictional office; no real fiscal data.
const KEY = {
  keyId: "00000000-0000-4000-8000-000000000001",
  officeId: "00000000-0000-4000-8000-000000000002",
  clientId: "00000000-0000-4000-8000-000000000003",
  scopes: ["calculations:write" as const],
}
const PROFILE: ClientDefaults = {
  regime: "lucro_presumido",
  uf: "RS",
  municipalityCode: "4314902",
}

/** An invoice of 20 goods items, the acceptance criterion of BE-03.3. */
const items = Array.from({ length: 20 }, (_, i) => ({
  ncm: "24021000",
  cst: "000",
  cClassTrib: "000001",
  taxBase: `${String(100 + i)}.50`,
  quantity: "1",
  unit: "UN",
}))
const invoice = { issuedAt: "2027-01-15T10:00:00-03:00", items }

function engineItem(n: number) {
  return {
    nObj: n,
    estadoItem: "CALCULO_SIMULADO",
    tribCalc: {
      IBSCBS: {
        CST: "000",
        cClassTrib: "000001",
        gIBSCBS: { vBC: dec("100.50"), gCBS: { pCBS: dec("8.80"), vCBS: dec("8.84") } },
        memoriaCalculo: { cbs: "Base de R$ 100,50 com aliquota de 8,80 %." },
      },
    },
  }
}

function fakeEngine(overrides: Partial<CalculationEngine> = {}) {
  const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
  return {
    getVersion: vi.fn(() => ok({ versaoApp: "1.7.2", versaoDb: "V0073" })),
    calculateRegimeGeralWithObservability: vi.fn(() =>
      ok({
        total: { tribCalc: { IBSCBSTot: { vBCIBSCBS: dec("2190.00") } } },
        items: [
          ...Array.from({ length: 19 }, (_, i) => ({
            ...engineItem(i + 1),
            status: "calculated" as const,
          })),
          {
            nObj: 20,
            estadoItem: "INCONSISTENCIA_ENTRADA" as const,
            status: "not-calculated" as const,
            errors: [{ code: "REG-011", pointer: "#/itens/19/ncm", detail: "NCM not found" }],
          },
        ],
      }),
    ),
    ...overrides,
  } as CalculationEngine & Record<keyof CalculationEngine, ReturnType<typeof vi.fn>>
}

interface CalculationBody {
  engine: unknown
  dataVersion: string
  regime: string
  estimate: boolean
  location: unknown
  totals: unknown
  items: { taxes?: unknown }[]
}

let closeApp: (() => Promise<unknown>) | undefined
afterEach(async () => {
  await closeApp?.()
  closeApp = undefined
})

async function start(engine?: CalculationEngine, profile: ClientDefaults | null = PROFILE) {
  const app = Fastify()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("apiKey", null)
  const authenticate = vi.fn((request: FastifyRequest) => {
    request.apiKey = KEY
    return Promise.resolve(undefined)
  })
  const loadDefaults = vi.fn(() => Promise.resolve(profile))
  await app.register(calculationRoutes, {
    prefix: "/v1/calculations",
    authenticate: [authenticate],
    loadDefaults,
    timeoutMs: 1000,
    ...(engine === undefined ? {} : { engine }),
  })
  await app.ready()
  closeApp = () => app.close()
  return { app, authenticate, loadDefaults }
}

const post = (app: Awaited<ReturnType<typeof start>>["app"], payload: unknown) =>
  app.inject({ method: "POST", url: "/v1/calculations", payload: payload as object })

describe("toEngineInput", () => {
  it("maps the invoice to the official engine input, decimals kept as text", () => {
    const input = toEngineInput("req-1", invoice, { uf: "RS", municipalityCode: "4314902" })
    expect(input).toMatchObject({
      id: "req-1",
      dhFatoGerador: "2027-01-15T10:00:00-03:00",
      municipio: 4314902,
      uf: "RS",
    })
    expect(input.itens).toHaveLength(20)
    expect(input.itens[0]).toEqual({
      numero: 1,
      ncm: "24021000",
      cst: "000",
      cClassTrib: "000001",
      baseCalculo: "100.50",
      quantidade: "1",
      unidade: "UN",
    })
  })

  it("passes nominal rates and the document model when sent", () => {
    const input = toEngineInput(
      "req-2",
      {
        issuedAt: "2027-01-15T10:00:00-03:00",
        documentModel: 55,
        items: [
          {
            nbs: "109052100",
            cst: "000",
            cClassTrib: "000001",
            taxBase: "10",
            nominalRates: { cbs: "8.8", ibsState: "0.1", ibsMunicipal: "0.05" },
          },
        ],
      },
      { uf: "RS", municipalityCode: "4314902" },
    )
    expect(input.tpDoc).toBe(55)
    expect(input.itens[0]).toMatchObject({
      nbs: "109052100",
      aliquotasNominais: { cbs: "8.8", ibsEstadual: "0.1", ibsMunicipal: "0.05" },
    })
  })
})

describe("POST /v1/calculations", () => {
  it("calculates a 20-item invoice through the official engine", async () => {
    const engine = fakeEngine()
    const { app, authenticate, loadDefaults } = await start(engine)
    const res = await post(app, invoice)
    expect(res.statusCode).toBe(200)
    expect(authenticate).toHaveBeenCalledOnce()
    expect(loadDefaults).toHaveBeenCalledWith(KEY.officeId, KEY.clientId)
    expect(engine.calculateRegimeGeralWithObservability).toHaveBeenCalledOnce()
    const body = res.json<CalculationBody>()
    expect(body.engine).toEqual({ name: "calculadora-rtc-regime-regular", version: "1.7.2" })
    expect(body.dataVersion).toBe("V0073")
    expect(body.regime).toBe("regular")
    expect(body.estimate).toBe(true)
    expect(body.location).toEqual({ uf: "RS", municipalityCode: "4314902" })
    expect(body.totals).toEqual({ tribCalc: { IBSCBSTot: { vBCIBSCBS: "2190" } } })
    expect(body.items).toHaveLength(20)
    expect(body.items[0]).toMatchObject({
      number: 1,
      status: "calculated",
      engineStatus: "CALCULO_SIMULADO",
      taxes: { IBSCBS: { gIBSCBS: { gCBS: { pCBS: "8.8", vCBS: "8.84" } } } },
    })
    expect(JSON.stringify(body.items[0]?.taxes)).toContain("8,80")
    expect(body.items[19]).toEqual({
      number: 20,
      status: "not-calculated",
      engineStatus: "INCONSISTENCIA_ENTRADA",
      errors: [{ code: "REG-011", pointer: "#/itens/19/ncm", detail: "NCM not found" }],
    })
  })

  it("prefers the location sent over the profile defaults", async () => {
    const engine = fakeEngine()
    const { app } = await start(engine)
    const res = await post(app, { ...invoice, uf: "SP", municipalityCode: "3550308" })
    expect(res.statusCode).toBe(200)
    expect(engine.calculateRegimeGeralWithObservability).toHaveBeenCalledWith(
      expect.objectContaining({ uf: "SP", municipio: 3550308 }),
      expect.anything(),
    )
  })

  it("answers 422 when no municipality is sent nor in the profile", async () => {
    const { app } = await start(fakeEngine(), { ...PROFILE, municipalityCode: null, uf: null })
    const res = await post(app, invoice)
    expect(res.statusCode).toBe(422)
    expect(res.json<{ code: string }>().code).toBe("LOCATION_MISSING")
  })

  it("answers 422 for a municipality outside the UF", async () => {
    const { app } = await start(fakeEngine())
    const res = await post(app, { ...invoice, uf: "SP", municipalityCode: "4314902" })
    expect(res.statusCode).toBe(422)
    expect(res.json<{ code: string }>().code).toBe("LOCATION_MISMATCH")
  })

  it("answers 422 while the client's regime is not set", async () => {
    const { app } = await start(fakeEngine(), { ...PROFILE, regime: null })
    const res = await post(app, invoice)
    expect(res.statusCode).toBe(422)
    expect(res.json<{ code: string }>().code).toBe("REGIME_MISSING")
  })

  it("answers 422 for Simples Nacional and MEI clients (not supported yet)", async () => {
    for (const regime of ["simples_nacional", "mei"]) {
      const engine = fakeEngine()
      const { app } = await start(engine, { ...PROFILE, regime })
      const res = await post(app, invoice)
      expect(res.statusCode).toBe(422)
      expect(res.json<{ code: string }>().code).toBe("REGIME_NOT_SUPPORTED")
      expect(engine.calculateRegimeGeralWithObservability).not.toHaveBeenCalled()
      await closeApp?.()
      closeApp = undefined
    }
  })

  it("rejects invalid invoices before calling the engine", async () => {
    const engine = fakeEngine()
    const { app } = await start(engine)
    for (const bad of [
      { ...invoice, items: [] },
      { ...invoice, items: [{ ...items[0], taxBase: "1e3" }] },
      { ...invoice, items: [{ ...items[0], taxBase: 100.5 }] },
      { ...invoice, items: [{ ...items[0], ncm: undefined }] },
      { ...invoice, items: [{ ...items[0], cClassTrib: "1" }] },
      { ...invoice, issuedAt: "2027-01-15" },
      { ...invoice, extra: true },
    ]) {
      expect((await post(app, bad)).statusCode).toBe(400)
    }
    expect(engine.calculateRegimeGeralWithObservability).not.toHaveBeenCalled()
  })

  it("maps engine rejections and outages to problem details", async () => {
    const cases: [EngineError, number][] = [
      [{ kind: "problem", status: 422, code: "VAL-001", errors: [] }, 422],
      [{ kind: "timeout", timeoutMs: 1000 }, 504],
      [{ kind: "network", message: "refused" }, 502],
    ]
    for (const [error, status] of cases) {
      const engine = fakeEngine({
        calculateRegimeGeralWithObservability: vi.fn(() =>
          Promise.resolve({ ok: false as const, error }),
        ),
      })
      const { app } = await start(engine)
      const res = await post(app, invoice)
      expect(res.statusCode).toBe(status)
      await closeApp?.()
      closeApp = undefined
    }
  })

  it("answers 503 without an engine", async () => {
    const { app } = await start(undefined)
    expect((await post(app, invoice)).statusCode).toBe(503)
  })
})
