import { createRegimeRegularClient, type RegimeGeralInput } from "@trs/engine-client"
import { dec } from "@trs/tax-legacy"
import { describe, expect, it, vi } from "vitest"
import { createReformEngine, type ReformRequest, type SimulationProfile } from "../src/index.js"

// Fictional company in Porto Alegre (RS): one product line and one service line.
const profile = {
  uf: "RS",
  reform: {
    municipalityCode: "4314902",
    sales: [
      { ncm: "84713012", cst: "000", cClassTrib: "000001", amount: dec("900000.00") },
      { nbs: "115022000", cst: "000", cClassTrib: "000001", amount: dec("300000.00") },
    ],
  },
} as SimulationProfile

// Shape of the engine's answers (ROCDomain, VersaoOutput, AliquotaDadosAbertosOutput); the
// values are fake, so these tests check the mapping, not the rates.
const VERSION = { versaoApp: "1.4.0", versaoDb: "42" }
const result = (cbs: string, ibs: string, is?: string) => ({
  objetos: [],
  total: {
    tribCalc: {
      IBSCBSTot: { vBCIBSCBS: "1200000.00", gCBS: { vCBS: cbs }, gIBS: { vIBS: ibs } },
      ...(is === undefined ? {} : { ISTot: { vIS: is } }),
    },
  },
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

/** Fake engine over HTTP: answers by path, records every request. */
function engine(routes: Record<string, () => Response>) {
  const requests: Request[] = []
  const fetch = vi.fn((request: Request) => {
    requests.push(request)
    const path = new URL(request.url).pathname.replace("/api/calculadora", "")
    const route = routes[path]
    return route ? Promise.resolve(route()) : Promise.reject(new Error(`no route ${path}`))
  })
  const client = createRegimeRegularClient({ baseUrl: "http://regime-regular:8080", fetch })
  const sentInput = async () => {
    const post = requests.find((r) => r.method === "POST")
    if (!post) throw new Error("no calculation request")
    return (await post.clone().json()) as RegimeGeralInput
  }
  return { reform: createReformEngine({ regimeRegular: client }), requests, sentInput }
}

const request = (year: ReformRequest["year"]): ReformRequest => ({
  year,
  date: `${String(year)}-01-01`,
  regime: "REGULAR",
  profile,
})

describe("createReformEngine (regime regular)", () => {
  it("2026: sends the sales mix without nominal rates and returns the engine totals", async () => {
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/regime-geral": () => json(result("10800.00", "1200.00")),
    })
    const r = await e.reform.calculate(request(2026))
    if (!r.ok) throw new Error(r.error.kind)

    expect(r.value.cbs.toFixed(2)).toBe("10800.00")
    expect(r.value.ibs.toFixed(2)).toBe("1200.00")
    expect(r.value.is.toFixed(2)).toBe("0.00")
    expect(r.value.engineTag).toBe("1.4.0")
    expect(r.value.provisional).toBe(false)

    const input = await e.sentInput()
    expect(input.municipio).toBe(4314902)
    expect(input.uf).toBe("RS")
    expect(input.dhFatoGerador).toBe("2026-01-01T12:00:00-03:00")
    expect(input.itens).toEqual([
      { numero: 1, ncm: "84713012", cst: "000", cClassTrib: "000001", baseCalculo: "900000" },
      { numero: 2, nbs: "115022000", cst: "000", cClassTrib: "000001", baseCalculo: "300000" },
    ])
    // Rates are only looked up from 2027.
    expect(e.requests.some((q) => q.url.includes("aliquota"))).toBe(false)
  })

  it("2027: CBS reference rate from the engine with the -0.1 p.p. adjustment, IBS from the law", async () => {
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/dados-abertos/aliquota-uniao": () =>
        json({ aliquotaReferencia: "8.8", aliquotaPropria: "0", formaAplicacao: "ACRESCIMO" }),
      "/regime-geral": () => json(result("104400.00", "1200.00", "0.00")),
    })
    const r = await e.reform.calculate(request(2027))
    if (!r.ok) throw new Error(r.error.kind)

    expect(r.value.provisional).toBe(true)
    expect(r.value.notices.join(" ")).toContain("art. 347")
    const item = (await e.sentInput()).itens[0]
    expect(item?.aliquotasNominais).toEqual({
      cbs: "8.7",
      ibsEstadual: "0.05",
      ibsMunicipal: "0.05",
    })
    const uniao = e.requests.find((q) => q.url.includes("aliquota-uniao"))
    expect(new URL(uniao?.url ?? "http://x").searchParams.get("data")).toBe("2027-01-01")
  })

  it("2029: IBS state and municipal rates from the engine, by IBGE code", async () => {
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/dados-abertos/aliquota-uniao": () => json({ aliquotaReferencia: "8.8" }),
      "/dados-abertos/aliquota-uf": () =>
        json({ aliquotaReferencia: "10", aliquotaPropria: "1", formaAplicacao: "DECRESCIMO" }),
      "/dados-abertos/aliquota-municipio": () =>
        json({ aliquotaReferencia: "8", aliquotaPropria: "7.5", formaAplicacao: "SUBSTITUICAO" }),
      "/regime-geral": () => json(result("1.00", "2.00")),
    })
    const r = await e.reform.calculate(request(2029))
    if (!r.ok) throw new Error(r.error.kind)

    const item = (await e.sentInput()).itens[1]
    expect(item?.aliquotasNominais).toEqual({ cbs: "8.8", ibsEstadual: "9", ibsMunicipal: "7.5" })
    const uf = e.requests.find((q) => q.url.includes("aliquota-uf"))
    expect(new URL(uf?.url ?? "http://x").searchParams.get("codigoUf")).toBe("43")
    const mun = e.requests.find((q) => q.url.includes("aliquota-municipio"))
    expect(new URL(mun?.url ?? "http://x").searchParams.get("codigoMunicipio")).toBe("4314902")
  })

  it("keeps the engine base, rates and calculation memory as published (MOT-03.2c)", async () => {
    const memoria = { cbs: "900000.00 x 0.9% = 8100.00", ibsUF: "uf", ibsMun: "mun" }
    const objetos = [
      {
        nObj: 1,
        tribCalc: {
          IBSCBS: {
            gIBSCBS: {
              vBC: "900000.00",
              gCBS: { pCBS: "0.9", vCBS: "8100.00" },
              gIBSUF: { pIBSUF: "0.1", vIBSUF: "900.00" },
              gIBSMun: { pIBSMun: "0", vIBSMun: "0.00" },
            },
            memoriaCalculo: memoria,
          },
          IS: { vBCIS: "900000.00", pIS: "0", vIS: "0.00", memoriaCalculo: "is" },
        },
      },
      {
        nObj: 2,
        tribCalc: {
          IBSCBS: { gIBSCBS: { vBC: "300000.00", gCBS: { pCBS: "0.9", vCBS: "2700.00" } } },
        },
      },
    ]
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/regime-geral": () => json({ ...result("10800.00", "1200.00"), objetos }),
    })
    const r = await e.reform.calculate(request(2026))
    if (!r.ok) throw new Error(r.error.kind)
    const m = r.value.memory
    expect(m?.cbs.base?.toFixed(2)).toBe("1200000.00") // engine total vBCIBSCBS
    expect(m?.cbs.rate?.toFixed()).toBe("0.9") // same pCBS on every item
    expect(m?.ibs.base?.toFixed(2)).toBe("1200000.00")
    expect(m?.ibs.rate).toBeNull() // published split in UF and municipal rates
    expect(m?.is).toEqual({ base: null, rate: null }) // one IS group for two items
    expect(m?.items[0]).toMatchObject({ item: 1, calculation: memoria, isCalculation: "is" })
    expect(m?.items[0]?.ibsStateRate?.toFixed()).toBe("0.1")
    expect(m?.items[1]).toMatchObject({ item: 2, ibsStateRate: null, calculation: null })
  })

  it("asks the engine version once per adapter", async () => {
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/regime-geral": () => json(result("1.00", "1.00")),
    })
    await e.reform.calculate(request(2026))
    await e.reform.calculate(request(2026))
    expect(e.requests.filter((q) => q.url.endsWith("/versao"))).toHaveLength(1)
  })

  it("returns the engine error, never a guess", async () => {
    const problem = {
      title: "Erro de validação",
      status: 422,
      errors: [{ code: "REG-011", pointer: "#/itens/0/cClassTrib" }],
    }
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/regime-geral": () => json(problem, 422),
    })
    const r = await e.reform.calculate(request(2026))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toMatchObject({ kind: "problem", status: 422, code: "REG-011" })
  })

  it("fails when the version cannot be read (no result without an engine tag)", async () => {
    const e = engine({ "/dados-abertos/versao": () => new Response("down", { status: 503 }) })
    const r = await e.reform.calculate(request(2026))
    expect(r).toEqual({ ok: false, error: { kind: "http", status: 503 } })
  })

  it("fails when the engine has no reference rate for the date", async () => {
    const e = engine({
      "/dados-abertos/versao": () => json(VERSION),
      "/dados-abertos/aliquota-uniao": () => json({}),
    })
    const r = await e.reform.calculate(request(2030))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.kind).toBe("invalid-response")
  })

  it("rejects Simples Nacional until its effective rates are decided", async () => {
    const e = engine({})
    await expect(
      e.reform.calculate({ ...request(2027), regime: "SIMPLES_NACIONAL" }),
    ).rejects.toThrow(/Simples Nacional/)
  })
})
