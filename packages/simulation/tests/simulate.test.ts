import { dec, transitionRules } from "@trs/tax-legacy"
import type { TransitionYear } from "@trs/shared-types"
import { describe, expect, it, vi } from "vitest"
import {
  simulate,
  type ReformEngine,
  type ReformRequest,
  type SimulationProfile,
  type YearResult,
} from "../src/index.js"

// Fictional company: R$ 1.2 million a year, 75% goods and 25% services, in RS.
const profile: SimulationProfile = {
  uf: "RS",
  goodsRevenue: dec("900000"),
  servicesRevenue: dec("300000"),
  issRate: "5",
  creditablePurchases: dec("400000"),
  simples: { annex: "I", rbt12: dec("1200000") },
  presumidoActivity: "COMMERCE_INDUSTRY",
  lucroReal: {
    accountingProfit: dec("150000"),
    irpj: { additions: dec("0"), exclusions: dec("0"), lossBalance: dec("0") },
    csll: { additions: dec("0"), exclusions: dec("0"), lossBalance: dec("0") },
  },
  payroll: { employeePayroll: dec("240000"), rat: { riskLevel: 1, fap: "1" }, fpas: "515" },
  reform: { municipalityCode: "4314902", sales: [] },
}

/** Fake engine: fixed CBS/IBS amounts, so the tests check the orchestration, not the rates. */
function fakeEngine(): ReformEngine & { calls: ReformRequest[] } {
  const calls: ReformRequest[] = []
  return {
    calls,
    calculate: vi.fn((request: ReformRequest) => {
      calls.push(request)
      return Promise.resolve({
        ok: true as const,
        value: {
          cbs: dec("1000.00"),
          ibs: dec("500.00"),
          is: dec("0.00"),
          engineTag: "v1.2.3",
          provisional: request.year > 2026,
          notices: [],
        },
      })
    }),
  }
}

const year = (years: YearResult[], y: TransitionYear): YearResult => {
  const found = years.find((r) => r.year === y)
  if (!found) throw new Error(`year ${String(y)} missing`)
  return found
}
const line = (r: YearResult, tax: string) => r.consumption.find((l) => l.tax === tax)

describe("simulate", () => {
  it("returns 2026-2033 for each regime with rule versions and engine tag", async () => {
    const result = await simulate(profile, fakeEngine())
    expect(result.scenarios.map((s) => s.regime)).toEqual(["SIMPLES", "PRESUMIDO", "REAL"])
    for (const s of result.scenarios) {
      expect(s.years.map((y) => y.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033])
    }
    expect(result.engineTags).toEqual(["v1.2.3"])
    expect(result.ruleVersions).toEqual(expect.arrayContaining(transitionRules(2027).ruleVersions))
    expect(result.provisional).toBe(true)
  })

  it("Presumido: cumulative PIS/Cofins in 2026 only, ICMS and ISS scaled, extinct in 2033", async () => {
    const [, presumido] = (await simulate(profile, fakeEngine())).scenarios
    if (!presumido) throw new Error("missing")
    const y2026 = year(presumido.years, 2026)
    expect(line(y2026, "PIS")?.amount.toFixed(2)).toBe("7800.00") // 1,200,000 × 0.65%
    expect(line(y2026, "COFINS")?.amount.toFixed(2)).toBe("36000.00") // × 3%
    expect(line(year(presumido.years, 2027), "PIS")).toBeUndefined()

    const icms2026 = line(y2026, "ICMS")
    const icms2029 = line(year(presumido.years, 2029), "ICMS")
    expect(icms2029?.rate?.toFixed(4)).toBe(icms2026?.rate?.times("0.9").toFixed(4))
    expect(line(year(presumido.years, 2030), "ISS")?.rate?.toFixed(4)).toBe("4.0000") // 5% × 0.8
    expect(line(year(presumido.years, 2033), "ICMS")).toBeUndefined()
    expect(line(year(presumido.years, 2033), "ISS")).toBeUndefined()
  })

  it("Real: non-cumulative PIS/Cofins with credits on purchases", async () => {
    const real = (await simulate(profile, fakeEngine())).scenarios[2]
    const y2026 = real ? year(real.years, 2026) : undefined
    if (!y2026) throw new Error("missing")
    // (1,200,000 − 400,000) × 1.65% and × 7.6%
    expect(line(y2026, "PIS")?.amount.toFixed(2)).toBe("13200.00")
    expect(line(y2026, "COFINS")?.amount.toFixed(2)).toBe("60800.00")
  })

  it("keeps income and payroll taxes separate and equal every year (ADR 012)", async () => {
    const [, presumido] = (await simulate(profile, fakeEngine())).scenarios
    if (!presumido) throw new Error("missing")
    const first = year(presumido.years, 2026)
    expect(first.income.map((l) => l.tax)).toEqual(["IRPJ", "CSLL"])
    expect(first.payroll.map((l) => l.tax)).toEqual(["CPP"])
    for (const y of presumido.years) {
      expect(y.income.map((l) => l.amount.toFixed(2))).toEqual(
        first.income.map((l) => l.amount.toFixed(2)),
      )
      expect(y.payroll[0]?.amount.toFixed(2)).toBe(first.payroll[0]?.amount.toFixed(2))
    }
  })

  it("takes CBS/IBS/IS only from the engine; 2026 test year is shown but not in the total", async () => {
    const engine = fakeEngine()
    const [, presumido] = (await simulate(profile, engine)).scenarios
    if (!presumido) throw new Error("missing")
    const y2026 = year(presumido.years, 2026)
    expect(line(y2026, "CBS")).toMatchObject({ inTotal: false })
    const y2027 = year(presumido.years, 2027)
    expect(line(y2027, "CBS")).toMatchObject({ inTotal: true, source: "ENGINE" })
    expect(line(y2027, "CBS")?.amount.toFixed(2)).toBe("1000.00")
    const counted = [...y2027.consumption, ...y2027.income, ...y2027.payroll]
      .filter((l) => l.inTotal)
      .reduce((acc, l) => acc.plus(l.amount), dec("0"))
    expect(y2027.total.toFixed(2)).toBe(counted.toFixed(2))
    expect(engine.calls.every((c) => c.regime === "REGULAR")).toBe(true)
  })

  it("Simples: DAS in 2026; later years wait for the transition rule of the DAS", async () => {
    const [simples] = (await simulate(profile, fakeEngine())).scenarios
    if (!simples) throw new Error("missing")
    const y2026 = year(simples.years, 2026)
    expect(y2026.status).toBe("computed")
    expect(y2026.income.map((l) => l.tax)).toEqual(["IRPJ", "CSLL"])
    expect(line(y2026, "CBS")).toBeUndefined() // test rates do not apply to Simples (art. 348)
    expect(year(simples.years, 2027).status).toBe("pending-decision")
  })

  it("carries the legal source of every current-tax line (MOT-03.2c)", async () => {
    const result = await simulate(profile, fakeEngine())
    for (const s of result.scenarios) {
      const y = year(s.years, 2026)
      const legacy = [...y.consumption, ...y.income, ...y.payroll].filter(
        (l) => l.source === "TAX_LEGACY",
      )
      expect(legacy.length).toBeGreaterThan(0)
      for (const l of legacy) expect(l.sources?.length, `${s.regime} ${l.tax}`).toBeGreaterThan(0)
      expect(y.consumption.filter((l) => l.source === "ENGINE").every((l) => !l.sources)).toBe(
        true,
      )
    }
  })

  it("stores the Simples DAS details: annex, bracket, RBT12 and effective rate", async () => {
    const [simples] = (await simulate(profile, fakeEngine())).scenarios
    if (!simples) throw new Error("missing")
    const y2026 = year(simples.years, 2026)
    expect(y2026.simplesDas).toMatchObject({ annex: "I", bracket: 4 })
    expect(y2026.simplesDas?.rbt12.toFixed(2)).toBe("1200000.00")
    expect(y2026.simplesDas?.effectiveRate.toFixed(4)).toBe(line(y2026, "ICMS")?.rate?.toFixed(4))
    expect(y2026.simplesDas?.sources.length).toBeGreaterThan(0)
    expect(year(simples.years, 2027).simplesDas).toBeUndefined()
  })

  it("fills engine lines with the engine's base and rate when it publishes them", async () => {
    const engine = fakeEngine()
    const items = [
      {
        item: 1,
        base: dec("1200000.00"),
        cbsRate: dec("0.9"),
        ibsStateRate: dec("0.1"),
        ibsMunicipalRate: dec("0"),
        isBase: null,
        isRate: null,
        calculation: null,
        isCalculation: null,
      },
    ]
    const memory = {
      cbs: { base: dec("1200000.00"), rate: dec("0.9") },
      ibs: { base: dec("1200000.00"), rate: null },
      is: { base: null, rate: null },
      items,
    }
    engine.calculate = (request) =>
      Promise.resolve({
        ok: true as const,
        value: {
          cbs: dec("10800.00"),
          ibs: dec("1200.00"),
          is: dec("0.00"),
          engineTag: "v1.2.3",
          provisional: request.year > 2026,
          notices: [],
          memory,
        },
      })
    const [presumido] = (await simulate(profile, engine, { regimes: ["PRESUMIDO"] })).scenarios
    if (!presumido) throw new Error("missing")
    const y2026 = year(presumido.years, 2026)
    expect(line(y2026, "CBS")?.base?.toFixed(2)).toBe("1200000.00")
    expect(line(y2026, "CBS")?.rate?.toFixed()).toBe("0.9")
    expect(line(y2026, "IBS")?.rate).toBeNull()
    expect(y2026.engineMemory).toEqual(items)
  })

  it("records an engine failure on the year instead of guessing", async () => {
    const engine: ReformEngine = {
      calculate: () =>
        Promise.resolve({ ok: false as const, error: { kind: "timeout", timeoutMs: 1000 } }),
    }
    const [, presumido] = (await simulate(profile, engine)).scenarios
    const y2027 = presumido ? year(presumido.years, 2027) : undefined
    expect(y2027?.status).toBe("engine-error")
    expect(y2027 && line(y2027, "CBS")).toBeUndefined()
  })

  it("simulates only the requested regimes and years", async () => {
    const engine = fakeEngine()
    const result = await simulate(profile, engine, { regimes: ["REAL"], years: [2027, 2028] })
    expect(result.scenarios.map((s) => s.regime)).toEqual(["REAL"])
    expect(result.scenarios[0]?.years.map((y) => y.year)).toEqual([2027, 2028])
    expect(engine.calls.map((c) => c.year)).toEqual([2027, 2028])
  })
})
