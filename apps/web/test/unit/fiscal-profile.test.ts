import { describe, expect, it } from "vitest"
import {
  type FiscalProfile,
  fiscalErrorKey,
  fiscalStepSchema,
  formatDecimal,
  parseDecimal,
  profileBody,
  resumeStep,
  scaled4,
  splitCodes,
  stepEnabled,
  stepsFor,
} from "../../app/utils/fiscal-profile"

const t = (key: string) => key
const DRAFT: FiscalProfile = {
  clientId: "7d1f0c2a-1111-4222-8333-444455556666",
  version: 0,
  regime: null,
  regimeHint: "simples_nacional",
  regimeConfirmed: false,
  simplesAnnex: null,
  rbt12: null,
  mainCnae: "6201501",
  secondaryCnaes: [],
  uf: "SP",
  municipalityCode: "3550308",
  revenue12m: null,
  payroll12m: null,
  salesMix: [],
  creditablePurchases: [],
  proLabore12m: null,
  individualContributors12m: null,
  ratPercent: null,
  fap: null,
  fpasCode: null,
  cprbOption: null,
  presumptionActivity: null,
  accountingProfit12m: null,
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

describe("fiscal profile steps", () => {
  it("shows only the regime step until a regime is chosen", () => {
    const generic = ["regime", "activity", "revenue", "payroll", "sales", "purchases", "icms"]
    expect(stepsFor(null)).toEqual(generic)
    expect(stepsFor("lucro_real")).toEqual([
      "regime",
      "activity",
      "revenue",
      "profit",
      "payroll",
      "sales",
      "purchases",
      "icms",
    ])
    const presumido = ["regime", "activity", "revenue", "payroll", "sales", "purchases", "icms"]
    expect(stepsFor("lucro_presumido")).toEqual(presumido)
  })

  it("lists the following steps as disabled until a regime is chosen", () => {
    expect(stepEnabled("regime", null)).toBe(true)
    for (const s of ["activity", "revenue", "payroll"] as const) {
      expect(stepEnabled(s, null)).toBe(false)
      expect(stepEnabled(s, "mei")).toBe(true)
    }
  })

  it("resumes a half-filled profile at the first step with a missing field", () => {
    expect(resumeStep(DRAFT)).toBe("regime")
    const confirmed = { ...DRAFT, regime: "simples_nacional" as const, regimeConfirmed: true }
    expect(resumeStep(confirmed)).toBe("revenue")
    expect(resumeStep({ ...confirmed, revenue12m: "100.00" })).toBe("revenue")
    const revenue = { ...confirmed, revenue12m: "100.00", rbt12: "100.00", simplesAnnex: "III" }
    expect(resumeStep(revenue)).toBe("payroll")
    const payroll = { ...revenue, payroll12m: "10.00" }
    expect(resumeStep(payroll)).toBe("sales")
    const line = { operationType: "goods" as const, ncm: "22030000", nbs: null, description: null }
    const mixed = { ...line, sharePercent: "100", amount: null, cst: null, cClassTrib: null }
    const done = { ...payroll, salesMix: [{ ...mixed, destination: "intrastate" as const }] }
    expect(resumeStep(done)).toBe("icms")
    const presumido = { ...DRAFT, regime: "lucro_presumido" as const, regimeConfirmed: true }
    expect(resumeStep({ ...presumido, revenue12m: "1.00", mainCnae: null })).toBe("activity")
    expect(resumeStep({ ...presumido, revenue12m: "1.00" })).toBe("activity")
    const activity = { ...presumido, revenue12m: "1.00", presumptionActivity: "services" }
    expect(resumeStep(activity)).toBe("payroll")
    const real = { ...DRAFT, regime: "lucro_real" as const, regimeConfirmed: true }
    expect(resumeStep({ ...real, revenue12m: "1.00" })).toBe("profit")
    expect(resumeStep({ ...real, revenue12m: "1.00", accountingProfit12m: "-5.00" })).toBe(
      "payroll",
    )
  })

  it("drops the read-only fields from the PUT body", () => {
    const body = profileBody({ ...DRAFT, regimeConfirmation: null } as FiscalProfile)
    for (const k of ["clientId", "version", "regimeHint", "regimeConfirmation", "updatedAt"]) {
      expect(body).not.toHaveProperty(k)
    }
    expect(body).toHaveProperty("stProducts", [])
  })
})

describe("decimal text", () => {
  it.each([
    ["1.234.567,89", "1234567.89"],
    ["1234,5", "1234.5"],
    ["1234.56", "1234.56"],
    ["-10,00", "-10.00"],
    ["  ", null],
    ["12a", "12a"],
  ])("parses %s", (input, out) => expect(parseDecimal(input)).toBe(out))

  it("formats stored text in pt-BR without number math", () => {
    expect(formatDecimal("1234567.89")).toBe("1.234.567,89")
    expect(formatDecimal("99999999999.99")).toBe("99.999.999.999,99")
    expect(formatDecimal("-5")).toBe("-5")
    expect(formatDecimal(null)).toBe("")
  })

  it("splits CNAE lists", () => {
    expect(splitCodes("6201-5/01, 6202300;\n")).toEqual(["6201501", "6202300"])
  })
})

describe("step validation", () => {
  const base = {
    regime: "lucro_real",
    regimeConfirmed: true,
    mainCnae: "6201-5/01",
    secondaryCnaes: "",
    uf: "SP",
    municipalityCode: "3550308",
    revenue12m: "1.000,00",
    rbt12: "",
    simplesAnnex: "",
    payroll12m: "",
    presumptionActivity: "",
    accountingProfit12m: "-1.234,56",
    irpjAdditions12m: "",
    irpjExclusions12m: "",
    irpjPriorLosses: "",
    csllAdditions12m: "",
    csllExclusions12m: "",
    csllPriorLosses: "",
    issRate: "",
    proLabore12m: "",
    individualContributors12m: "",
    ratPercent: "1,5",
    fap: "0,5",
    fpasCode: "515",
    cprbOption: "",
  }
  const schema = fiscalStepSchema(t)
  const ok = (patch: Record<string, unknown>) => schema.safeParse({ ...base, ...patch }).success

  it("accepts a valid step and blank fields", () => expect(ok({})).toBe(true))
  it.each([
    [{ revenue12m: "1,234" }],
    [{ mainCnae: "123" }],
    [{ secondaryCnaes: "6201501, 12" }],
    [{ regime: "", regimeConfirmed: true }],
    [{ irpjAdditions12m: "-1,00" }],
    [{ ratPercent: "100,0001" }],
    [{ ratPercent: "1,23456" }],
    [{ fap: "0,4999" }],
    [{ fap: "2,0001" }],
    [{ fpasCode: "51" }],
    [{ issRate: "1,9999" }],
    [{ issRate: "5,0001" }],
  ])("rejects %o", (patch) => expect(ok(patch)).toBe(false))
  it.each([[{ ratPercent: "100" }], [{ fap: "2" }], [{ fap: "1,2345" }]])("accepts %o", (patch) =>
    expect(ok(patch)).toBe(true),
  )
  it("accepts the ISS rate limits", () => {
    expect(ok({ issRate: "2" })).toBe(true)
    expect(ok({ issRate: "5" })).toBe(true)
  })
  it("scales decimal text without float math", () => {
    expect(scaled4("0.5")).toBe(5000n)
    expect(scaled4("100")).toBe(1000000n)
    expect(scaled4("1.2345")).toBe(12345n)
  })
  it("maps API failures to messages", () => {
    expect(fiscalErrorKey({ response: { status: 412 } })).toBe("fiscal.errors.stale")
    expect(fiscalErrorKey({ response: { status: 400 } })).toBe("fiscal.errors.invalid")
    expect(fiscalErrorKey(new TypeError("x"))).toBe("clients.errors.network")
  })
})
