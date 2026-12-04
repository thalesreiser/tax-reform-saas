import { describe, expect, it } from "vitest"
import {
  NoRuleInForceError,
  calculateLucroReal,
  calculateLucroRealMonthlyEstimate,
  dec,
  format,
} from "../src/index.js"

// Fictional companies and amounts; only rates, thresholds and the 30% limit come from the law.
const noAdjustments = { additions: dec("0"), exclusions: dec("0"), lossBalance: dec("0") }

describe("calculateLucroReal", () => {
  it("computes a quarter with additions and exclusions, no losses", () => {
    // 100,000 + 10,000 - 5,000 = 105,000
    // IRPJ 15% = 15,750; surcharge (105,000 - 60,000) × 10% = 4,500; CSLL 9% = 9,450
    const adjust = { additions: dec("10000"), exclusions: dec("5000"), lossBalance: dec("0") }
    const r = calculateLucroReal({
      periodEnd: "2026-03-31",
      period: "quarterly",
      taxpayer: "general",
      accountingProfit: dec("100000"),
      irpj: adjust,
      csll: adjust,
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.adjusted, 2)).toBe("105000.00")
    expect(format(r.irpj.taxable, 2)).toBe("105000.00")
    expect(format(r.irpj.normal, 2)).toBe("15750.00")
    expect(format(r.irpj.surcharge, 2)).toBe("4500.00")
    expect(format(r.irpj.total, 2)).toBe("20250.00")
    expect(format(r.csll.total, 2)).toBe("9450.00")
    expect(r.ruleVersions).toContain("irpj-csll.loss-offset-limit@1995-01-01")
    expect(r.notices.length).toBeGreaterThan(0)
  })

  it("limits loss offset to 30% of adjusted profit, separately per base", () => {
    // Adjusted 105,000. IRPJ: limit 31,500 < balance 50,000 → taxable 73,500,
    // IRPJ 11,025 + (73,500 - 60,000) × 10% = 1,350 → 12,375; balance left 18,500.
    // CSLL: balance 20,000 < limit 31,500 → base 85,000 × 9% = 7,650; balance left 0.
    const r = calculateLucroReal({
      periodEnd: "2026-06-30",
      period: "quarterly",
      taxpayer: "general",
      accountingProfit: dec("105000"),
      irpj: { ...noAdjustments, lossBalance: dec("50000") },
      csll: { ...noAdjustments, lossBalance: dec("20000") },
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.lossOffset, 2)).toBe("31500.00")
    expect(format(r.irpj.taxable, 2)).toBe("73500.00")
    expect(format(r.irpj.total, 2)).toBe("12375.00")
    expect(format(r.irpj.lossBalanceAfter, 2)).toBe("18500.00")
    expect(format(r.csll.lossOffset, 2)).toBe("20000.00")
    expect(format(r.csll.total, 2)).toBe("7650.00")
    expect(format(r.csll.lossBalanceAfter, 2)).toBe("0.00")
  })

  it("rounds the 30% limit half-even", () => {
    // 10,000.05 × 30% = 3,000.015 → 3,000.02; taxable 7,000.03 × 15% = 1,050.0045 → 1,050.00
    const r = calculateLucroReal({
      periodEnd: "2026-03-31",
      period: "quarterly",
      taxpayer: "general",
      accountingProfit: dec("10000.05"),
      irpj: { ...noAdjustments, lossBalance: dec("5000") },
      csll: noAdjustments,
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.lossOffset, 2)).toBe("3000.02")
    expect(format(r.irpj.taxable, 2)).toBe("7000.03")
    expect(format(r.irpj.total, 2)).toBe("1050.00")
  })

  it("adds a period loss to the balance and owes nothing", () => {
    // -40,000 + 5,000 = -35,000 → balance 10,000 + 35,000 = 45,000
    const adjust = { additions: dec("5000"), exclusions: dec("0"), lossBalance: dec("10000") }
    const r = calculateLucroReal({
      periodEnd: "2026-09-30",
      period: "quarterly",
      taxpayer: "general",
      accountingProfit: dec("-40000"),
      irpj: adjust,
      csll: adjust,
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.taxable, 2)).toBe("0.00")
    expect(format(r.irpj.total, 2)).toBe("0.00")
    expect(format(r.irpj.lossOffset, 2)).toBe("0.00")
    expect(format(r.irpj.lossBalanceAfter, 2)).toBe("45000.00")
    expect(format(r.csll.total, 2)).toBe("0.00")
    expect(format(r.csll.lossBalanceAfter, 2)).toBe("45000.00")
  })

  it("has no surcharge at exactly the quarterly threshold", () => {
    const r = calculateLucroReal({
      periodEnd: "2026-03-31",
      period: "quarterly",
      taxpayer: "general",
      accountingProfit: dec("60000"),
      irpj: noAdjustments,
      csll: noAdjustments,
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.surcharge, 2)).toBe("0.00")
    expect(format(r.irpj.total, 2)).toBe("9000.00")
  })

  it("uses the annual threshold (R$ 240,000) and subtracts the estimates paid", () => {
    // IRPJ 300,000 × 15% = 45,000 + 60,000 × 10% = 6,000 → 51,000; minus 50,000 paid → 1,000
    // CSLL 27,000; minus 28,000 paid → -1,000 (negative balance)
    const r = calculateLucroReal({
      periodEnd: "2026-12-31",
      period: "annual",
      taxpayer: "general",
      accountingProfit: dec("300000"),
      irpj: noAdjustments,
      csll: noAdjustments,
      estimatesPaid: { irpj: dec("50000"), csll: dec("28000") },
    })
    if (r.status !== "computed") throw new Error("expected computed")
    expect(format(r.irpj.total, 2)).toBe("51000.00")
    expect(format(r.irpj.payable, 2)).toBe("1000.00")
    expect(format(r.csll.total, 2)).toBe("27000.00")
    expect(format(r.csll.payable, 2)).toBe("-1000.00")
  })

  it("returns unsupported for financial institutions", () => {
    const r = calculateLucroReal({
      periodEnd: "2026-03-31",
      period: "quarterly",
      taxpayer: "financial-institution",
      accountingProfit: dec("100000"),
      irpj: noAdjustments,
      csll: noAdjustments,
    })
    expect(r.status).toBe("unsupported")
  })

  it("throws before the rules are in force", () => {
    expect(() =>
      calculateLucroReal({
        periodEnd: "1990-03-31",
        period: "quarterly",
        taxpayer: "general",
        accountingProfit: dec("1000"),
        irpj: noAdjustments,
        csll: noAdjustments,
      }),
    ).toThrow(NoRuleInForceError)
  })
})

describe("calculateLucroRealMonthlyEstimate", () => {
  it("applies the monthly threshold to already-presumed bases", () => {
    // IRPJ 32,000 × 15% = 4,800 + 12,000 × 10% = 1,200 → 6,000; CSLL 24,000 × 9% = 2,160
    const r = calculateLucroRealMonthlyEstimate({
      month: "2026-04-30",
      irpjBase: dec("32000"),
      csllBase: dec("24000"),
    })
    expect(format(r.irpj.total, 2)).toBe("6000.00")
    expect(format(r.irpj.surcharge, 2)).toBe("1200.00")
    expect(format(r.csll.total, 2)).toBe("2160.00")
  })
})
