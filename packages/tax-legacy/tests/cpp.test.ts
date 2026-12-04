import { describe, expect, it } from "vitest"
import {
  CprbNotAvailableError,
  FapOutOfRangeError,
  NoRuleInForceError,
  calculateCpp,
  calculateSimplesAnnexIvCpp,
  dec,
  format,
} from "../src/index.js"

// Fictional payrolls and revenues; only the rates come from the law.
const base = {
  date: "2026-03-31",
  employeePayroll: dec("100000"),
  individualContributorPay: dec("10000"),
  rat: { riskLevel: 2, fap: "1.2345" },
  fpas: "515",
} as const

const amounts = (r: ReturnType<typeof calculateCpp>) =>
  Object.fromEntries(r.components.map((c) => [c.kind, format(c.amount, 2)]))

describe("calculateCpp on payroll", () => {
  it("applies 20% + 20%, RAT × FAP and third parties", () => {
    const result = calculateCpp(base)
    // 100000 × 20% = 20000; 10000 × 20% = 2000; RAT 2 × 1.2345 = 2.469% → 2469;
    // FPAS 515 = 5.8% → 5800
    expect(amounts(result)).toEqual({
      "employer-payroll": "20000.00",
      "individual-contributors": "2000.00",
      rat: "2469.00",
      "third-parties": "5800.00",
    })
    expect(format(result.total, 2)).toBe("30269.00")
  })

  it("publishes the RAT × FAP rate at 4 places, half-even", () => {
    // 3 × 0.50005 = 1.50015 → 1.5002 (tie to even); 1000 × 1.5002% = 15.002 → 15.00
    const r = calculateCpp({
      ...base,
      employeePayroll: dec("1000"),
      rat: { riskLevel: 3, fap: "0.50005" },
    })
    const rat = r.components.find((c) => c.kind === "rat")
    expect(format(rat?.rate ?? dec("0"), 4)).toBe("1.5002")
    expect(format(rat?.amount ?? dec("0"), 2)).toBe("15.00")
  })

  it("uses FPAS 507 (industry) at 5.8%", () => {
    expect(amounts(calculateCpp({ ...base, fpas: "507" }))["third-parties"]).toBe("5800.00")
  })

  it("rejects a FAP outside 0.5-2.0", () => {
    expect(() => calculateCpp({ ...base, rat: { riskLevel: 1, fap: "2.0001" } })).toThrow(
      FapOutOfRangeError,
    )
    expect(() => calculateCpp({ ...base, rat: { riskLevel: 1, fap: "0.4999" } })).toThrow(
      FapOutOfRangeError,
    )
  })

  it("records rule versions and sources", () => {
    const r = calculateCpp(base)
    expect(r.ruleVersions).toContain("cpp.rates@2020-01-01")
    expect(r.ruleVersions).toContain("cpp.third-parties@2020-01-01")
    expect(r.sources.some((s) => s.norm === "Lei 8.212/1991")).toBe(true)
    expect(r.notices.length).toBeGreaterThan(0)
  })

  it("has no rule before 2020", () => {
    expect(() => calculateCpp({ ...base, date: "2019-12-31" })).toThrow(NoRuleInForceError)
  })
})

describe("calculateCpp with CPRB (Lei 14.973/2024 phase-out)", () => {
  const cprb = { revenue: dec("500000"), rate: "4.5" }

  it("2024: full CPRB, no CPP on payroll", () => {
    const r = calculateCpp({ ...base, date: "2024-06-30", cprb })
    // 500000 × 4.5% = 22500
    expect(amounts(r)).toMatchObject({
      "employer-payroll": "0.00",
      "individual-contributors": "0.00",
      cprb: "22500.00",
      rat: "2469.00",
      "third-parties": "5800.00",
    })
  })

  it("2025: 5% on payroll and 80% of the CPRB rate", () => {
    // 100000 × 5% = 5000; 10000 × 5% = 500; 4.5 × 0.8 = 3.6% × 500000 = 18000
    expect(amounts(calculateCpp({ ...base, date: "2025-01-31", cprb }))).toMatchObject({
      "employer-payroll": "5000.00",
      "individual-contributors": "500.00",
      cprb: "18000.00",
    })
  })

  it("2026: 10% on payroll and 60% of the CPRB rate", () => {
    // 4.5 × 0.6 = 2.7% × 500000 = 13500
    const r = calculateCpp({ ...base, cprb })
    expect(amounts(r)).toMatchObject({
      "employer-payroll": "10000.00",
      "individual-contributors": "1000.00",
      cprb: "13500.00",
    })
    expect(format(r.total, 2)).toBe("32769.00") // 10000 + 1000 + 13500 + 2469 + 5800
  })

  it("2027: 15% on payroll and 40% of the CPRB rate", () => {
    // 4.5 × 0.4 = 1.8% × 500000 = 9000
    expect(amounts(calculateCpp({ ...base, date: "2027-12-31", cprb }))).toMatchObject({
      "employer-payroll": "15000.00",
      "individual-contributors": "1500.00",
      cprb: "9000.00",
    })
  })

  it("2028: CPRB is no longer available", () => {
    expect(() => calculateCpp({ ...base, date: "2028-01-01", cprb })).toThrow(CprbNotAvailableError)
  })
})

describe("calculateSimplesAnnexIvCpp", () => {
  it("charges CPP and RAT × FAP outside the DAS, without third parties", () => {
    const r = calculateSimplesAnnexIvCpp({
      date: base.date,
      employeePayroll: base.employeePayroll,
      individualContributorPay: base.individualContributorPay,
      rat: base.rat,
    })
    expect(amounts(r)).toEqual({
      "employer-payroll": "20000.00",
      "individual-contributors": "2000.00",
      rat: "2469.00",
    })
    expect(format(r.total, 2)).toBe("24469.00")
  })
})
