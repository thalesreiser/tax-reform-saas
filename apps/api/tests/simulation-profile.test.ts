import { describe, expect, it } from "vitest"
import type { FiscalProfile } from "../src/routes/fiscal-profile.js"
import { toSimulationProfile } from "../src/simulations/profile.js"

// Fictional company, example values only.
const base: FiscalProfile = {
  clientId: "00000000-0000-4000-8000-000000000001",
  version: 3,
  regime: "lucro_presumido",
  regimeHint: null,
  regimeConfirmed: true,
  regimeConfirmation: null,
  simplesAnnex: "I",
  rbt12: "1200000.00",
  mainCnae: "4711302",
  secondaryCnaes: [],
  uf: "RS",
  municipalityCode: "4314902",
  revenue12m: "1200000.00",
  payroll12m: "240000.00",
  // prettier-ignore
  salesMix: [
    { operationType: "goods", ncm: "22021000", nbs: null, description: null, sharePercent: "75.0000", amount: null, cst: "000", cClassTrib: "000001", destination: "intrastate" },
    { operationType: "services", ncm: null, nbs: "101011000", description: null, sharePercent: null, amount: "300000.00", cst: "000", cClassTrib: "000001", destination: "intrastate" },
  ],
  creditablePurchases: [
    { category: "goods_for_resale", description: null, amount: "300000.00" },
    { category: "energy", description: null, amount: "100000.00" },
  ],
  proLabore12m: null,
  individualContributors12m: null,
  ratPercent: "1.0000",
  fap: "1.0000",
  fpasCode: "515",
  cprbOption: false,
  presumptionActivity: "goods_and_industry",
  accountingProfit12m: "150000.00",
  irpjAdditions12m: null,
  irpjExclusions12m: null,
  irpjPriorLosses: null,
  csllAdditions12m: null,
  csllExclusions12m: null,
  csllPriorLosses: null,
  issRate: null,
  stProducts: [],
  stateBenefits: [],
  updatedAt: null,
}

describe("toSimulationProfile", () => {
  it("maps the stored profile to annual decimal figures", () => {
    const r = toSimulationProfile(base, ["SIMPLES", "PRESUMIDO", "REAL"], "5")
    if (!r.ok) throw new Error(JSON.stringify(r.issues))
    const p = r.profile
    expect(p.goodsRevenue.toFixed(2)).toBe("900000.00") // 75% of revenue12m
    expect(p.servicesRevenue.toFixed(2)).toBe("300000.00") // amount wins over share
    expect(p.creditablePurchases.toFixed(2)).toBe("400000.00")
    expect(p.presumidoActivity).toBe("COMMERCE_INDUSTRY")
    expect(p.payroll).toMatchObject({ rat: { riskLevel: 1, fap: "1.0000" }, fpas: "515" })
    expect(p.lucroReal.irpj.additions.isZero()).toBe(true)
    expect(p.simples).toMatchObject({ annex: "I" })
    expect(p.reform.municipalityCode).toBe("4314902")
    expect(p.reform.sales.map((s) => [s.ncm ?? s.nbs, s.amount.toFixed(2)])).toEqual([
      ["22021000", "900000.00"],
      ["101011000", "300000.00"],
    ])
  })

  it("requires the ISS rate only when there is services revenue", () => {
    const r = toSimulationProfile(base, ["PRESUMIDO"], null)
    expect(r.ok ? [] : r.issues).toEqual([{ field: "issRate", problem: "missing" }])
    const goodsOnly = { ...base, salesMix: base.salesMix.slice(0, 1) }
    expect(toSimulationProfile(goodsOnly, ["PRESUMIDO"], null).ok).toBe(true)
  })

  it("reads the ISS rate from the profile; the request value overrides it", () => {
    const stored = { ...base, issRate: "3.0000" }
    const r = toSimulationProfile(stored, ["PRESUMIDO"])
    expect(r.ok ? r.profile.issRate : null).toBe("3.0000")
    const o = toSimulationProfile(stored, ["PRESUMIDO"], "5")
    expect(o.ok ? o.profile.issRate : null).toBe("5")
  })

  it("asks only for the fields of the requested regimes", () => {
    const thin = { ...base, ratPercent: null, fpasCode: null, accountingProfit12m: null }
    expect(toSimulationProfile(thin, ["SIMPLES"], "5").ok).toBe(true)
    const r = toSimulationProfile(thin, ["REAL"], "5")
    expect(r.ok ? [] : r.issues.map((i) => i.field)).toEqual([
      "ratPercent",
      "fpasCode",
      "accountingProfit12m",
    ])
  })

  it("requires the CBS/IBS classification of each sale for the regular regime", () => {
    const [goods] = base.salesMix
    const unclassified = { ...base, salesMix: goods ? [{ ...goods, cst: null }] : [] }
    expect(toSimulationProfile(unclassified, ["SIMPLES"], null).ok).toBe(true)
    const r = toSimulationProfile(unclassified, ["REAL"], null)
    expect(r.ok ? [] : r.issues).toEqual([{ field: "salesMix[0].cst", problem: "missing" }])
  })

  it("reports activities, FPAS and RAT the rule tables do not cover instead of guessing", () => {
    const odd = { ...base, presumptionActivity: "financial", fpasCode: "566", ratPercent: "1.5" }
    const r = toSimulationProfile(odd, ["PRESUMIDO"], "5")
    expect(r.ok ? [] : r.issues).toEqual([
      { field: "ratPercent", problem: "invalid" },
      { field: "fpasCode", problem: "unsupported" },
      { field: "presumptionActivity", problem: "unsupported" },
    ])
  })
})
