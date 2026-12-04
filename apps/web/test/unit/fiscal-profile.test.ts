import { describe, expect, it } from "vitest"
import {
  type FiscalProfile,
  fiscalErrorKey,
  fiscalStepSchema,
  formatDecimal,
  parseDecimal,
  profileBody,
  resumeStep,
  splitCodes,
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
  stProducts: [],
  stateBenefits: [],
  updatedAt: null,
}

describe("fiscal profile steps", () => {
  it("shows only the regime step until a regime is chosen", () => {
    expect(stepsFor(null)).toEqual(["regime"])
    expect(stepsFor("lucro_real")).toEqual(["regime", "activity", "revenue", "payroll"])
  })

  it("resumes a half-filled profile at the first step with a missing field", () => {
    expect(resumeStep(DRAFT)).toBe("regime")
    const confirmed = { ...DRAFT, regime: "simples_nacional" as const, regimeConfirmed: true }
    expect(resumeStep(confirmed)).toBe("revenue")
    expect(resumeStep({ ...confirmed, revenue12m: "100.00" })).toBe("revenue")
    const revenue = { ...confirmed, revenue12m: "100.00", rbt12: "100.00", simplesAnnex: "III" }
    expect(resumeStep(revenue)).toBe("payroll")
    expect(resumeStep({ ...revenue, payroll12m: "10.00" })).toBe("payroll")
    const presumido = { ...DRAFT, regime: "lucro_presumido" as const, regimeConfirmed: true }
    expect(resumeStep({ ...presumido, revenue12m: "1.00", mainCnae: null })).toBe("activity")
    expect(resumeStep({ ...presumido, revenue12m: "1.00" })).toBe("payroll")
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
    proLabore12m: "",
    individualContributors12m: "",
    ratPercent: "3",
    fap: "1,2",
    fpasCode: "515",
  }
  const schema = fiscalStepSchema(t)
  const ok = (patch: Record<string, unknown>) => schema.safeParse({ ...base, ...patch }).success

  it("accepts a valid step and blank fields", () => expect(ok({})).toBe(true))
  it.each([
    [{ revenue12m: "1,234" }],
    [{ ratPercent: "101" }],
    [{ fap: "0,4" }],
    [{ fap: "2,1" }],
    [{ mainCnae: "123" }],
    [{ secondaryCnaes: "6201501, 12" }],
    [{ fpasCode: "51" }],
    [{ regime: "", regimeConfirmed: true }],
  ])("rejects %o", (patch) => expect(ok(patch)).toBe(false))
  it("accepts the FAP bounds", () => {
    expect(ok({ fap: "0,5" })).toBe(true)
    expect(ok({ fap: "2" })).toBe(true)
    expect(ok({ ratPercent: "100" })).toBe(true)
  })

  it("maps API failures to messages", () => {
    expect(fiscalErrorKey({ response: { status: 412 } })).toBe("fiscal.errors.stale")
    expect(fiscalErrorKey({ response: { status: 400 } })).toBe("fiscal.errors.invalid")
    expect(fiscalErrorKey(new TypeError("x"))).toBe("clients.errors.network")
  })
})
