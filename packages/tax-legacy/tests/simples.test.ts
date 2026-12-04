import { describe, expect, it } from "vitest"
import {
  SIMPLES_ANNEXES,
  SIMPLES_ANNEX_TABLES,
  SimplesInputError,
  SimplesUnsupportedError,
  calculateSimples,
  dec,
  format,
  resolveRule,
  sum,
  type SimplesResult,
} from "../src/index.js"

// Fictional companies; expected values computed by hand from LC 123/2006, Anexos I-V.
const DATE = "2026-03-10"

function shares(result: SimplesResult): Record<string, string> {
  return Object.fromEntries(result.shares.map((s) => [s.tax, format(s.amount, 2)]))
}

describe("Simples Nacional tables", () => {
  it("has six brackets per annex and shares that add up to 100%", () => {
    const tables = resolveRule(SIMPLES_ANNEX_TABLES, DATE).value
    for (const annex of SIMPLES_ANNEXES) {
      expect(tables[annex].brackets).toHaveLength(6)
      for (const bracket of tables[annex].brackets) {
        const total = sum(Object.values(bracket.shares).map((s) => dec(s)))
        expect(format(total, 2), `annex ${annex} up to ${bracket.upTo}`).toBe("100.00")
      }
    }
  })
})

describe("calculateSimples", () => {
  it("annex I, 2nd bracket: effective rate and DAS split (shop with RBT12 R$ 300k)", () => {
    // (300000 × 7.3% − 5940) ÷ 300000 = 5.32%; 25000 × 5.32% = 1330.00
    const r = calculateSimples({
      date: DATE,
      annex: "I",
      rbt12: dec("300000"),
      revenue: dec("25000"),
    })
    expect(r.annex).toBe("I")
    expect(r.bracket).toBe(2)
    expect(format(r.effectiveRate, 4)).toBe("5.3200")
    expect(format(r.amount, 2)).toBe("1330.00")
    expect(shares(r)).toEqual({
      IRPJ: "73.15",
      CSLL: "46.55",
      COFINS: "169.44",
      PIS: "36.71",
      CPP: "551.95",
      ICMS: "452.20",
    })
    expect(r.cppOutsideDas).toBe(false)
    expect(r.ruleVersions).toEqual(["simples.annexes@2018-01-01"])
  })

  it("annex III, 1st bracket: nominal rate without deduction", () => {
    const r = calculateSimples({
      date: DATE,
      annex: "III",
      rbt12: dec("150000"),
      revenue: dec("10000"),
    })
    expect(r.bracket).toBe(1)
    expect(format(r.effectiveRate, 4)).toBe("6.0000")
    expect(shares(r)).toEqual({
      IRPJ: "24.00",
      CSLL: "21.00",
      COFINS: "76.92",
      PIS: "16.68",
      CPP: "260.40",
      ISS: "201.00",
    })
  })

  it("rounds the effective rate to 4 places and the total is the sum of the shares", () => {
    // Annex V, 2nd bracket: (270000 × 18% − 4500) ÷ 270000 = 16.3333...%
    const r = calculateSimples({
      date: DATE,
      annex: "V",
      rbt12: dec("270000"),
      revenue: dec("10000"),
    })
    expect(format(r.effectiveRate, 4)).toBe("16.3333")
    expect(shares(r)).toEqual({
      IRPJ: "375.67",
      CSLL: "245.00",
      COFINS: "230.30",
      PIS: "49.82",
      CPP: "454.88",
      ISS: "277.67",
    })
    expect(format(r.amount, 2)).toBe("1633.34")
  })

  it("annex IV keeps CPP outside the DAS", () => {
    // (1000000 × 14% − 39780) ÷ 1000000 = 10.022%; 80000 × 10.022% = 8017.60
    const r = calculateSimples({
      date: DATE,
      annex: "IV",
      rbt12: dec("1000000"),
      revenue: dec("80000"),
    })
    expect(r.bracket).toBe(4)
    expect(format(r.amount, 2)).toBe("8017.60")
    expect(shares(r)).toEqual({
      IRPJ: "1427.13",
      CSLL: "1539.38",
      COFINS: "1515.33",
      PIS: "328.72",
      ISS: "3207.04",
    })
    expect(r.cppOutsideDas).toBe(true)
    expect(r.notices.join(" ")).toContain("CPP")
  })

  it("annex III, 5th bracket: caps ISS at 5% and moves the rest to federal taxes", () => {
    // (3000000 × 21% − 125640) ÷ 3000000 = 16.812% > 14.92537%; federal part 11.812%
    const r = calculateSimples({
      date: DATE,
      annex: "III",
      rbt12: dec("3000000"),
      revenue: dec("100000"),
    })
    expect(format(r.effectiveRate, 4)).toBe("16.8120")
    expect(shares(r)).toEqual({
      IRPJ: "711.08",
      CSLL: "621.31",
      COFINS: "2277.35",
      PIS: "493.74",
      CPP: "7708.51",
      ISS: "5000.00",
    })
    expect(format(r.amount, 2)).toBe("16811.99")
    expect(r.ruleVersions).toContain("simples.annex-iii.iss-cap@2018-01-01")
  })

  it("6th bracket: ICMS is paid outside the DAS", () => {
    // Annex I: (4000000 × 19% − 378000) ÷ 4000000 = 9.55%; 300000 × 9.55% = 28650.00
    const r = calculateSimples({
      date: DATE,
      annex: "I",
      rbt12: dec("4000000"),
      revenue: dec("300000"),
    })
    expect(r.bracket).toBe(6)
    expect(shares(r)).toEqual({
      IRPJ: "3867.75",
      CSLL: "2865.00",
      COFINS: "8099.36", // 8099.355, half-even
      PIS: "1756.24", // 1756.245, half-even
      CPP: "12061.65",
    })
    expect(format(r.amount, 2)).toBe("28650.00")
    expect(r.notices.join(" ")).toContain("fora do DAS")
  })

  describe("factor R", () => {
    const base = {
      date: DATE,
      annex: "FACTOR_R",
      rbt12: dec("600000"),
      revenue: dec("50000"),
    } as const

    it("taxes in annex III when payroll is at least 28% of RBT12", () => {
      // 180000 ÷ 600000 = 30%; (600000 × 13.5% − 17640) ÷ 600000 = 10.56%
      const r = calculateSimples({ ...base, payroll12: dec("180000") })
      expect(r.annex).toBe("III")
      expect(format(r.factorR ?? dec("0"), 4)).toBe("0.3000")
      expect(format(r.amount, 2)).toBe("5280.00")
      expect(r.ruleVersions).toContain("simples.factor-r@2018-01-01")
    })

    it("uses annex III at exactly 28%", () => {
      expect(calculateSimples({ ...base, payroll12: dec("168000") }).annex).toBe("III")
    })

    it("taxes in annex V below 28%", () => {
      // 150000 ÷ 600000 = 25%; (600000 × 19.5% − 9900) ÷ 600000 = 17.85%
      const r = calculateSimples({ ...base, payroll12: dec("150000") })
      expect(r.annex).toBe("V")
      expect(format(r.amount, 2)).toBe("8925.00")
    })

    it("requires the payroll", () => {
      expect(() => calculateSimples(base)).toThrow(SimplesInputError)
    })
  })

  it.each([
    ["zero RBT12 (start of activity)", "0"],
    ["RBT12 above R$ 4.8 million", "4800000.01"],
  ])("rejects %s", (_label, rbt12) => {
    expect(() =>
      calculateSimples({ date: DATE, annex: "I", rbt12: dec(rbt12), revenue: dec("1000") }),
    ).toThrow(SimplesInputError)
  })

  it("does not guess the annex IV ISS cap", () => {
    // (3000000 × 22% − 183780) ÷ 3000000 = 15.874%; ISS 40% of it = 6.3496% > 5%
    expect(() =>
      calculateSimples({ date: DATE, annex: "IV", rbt12: dec("3000000"), revenue: dec("1000") }),
    ).toThrow(SimplesUnsupportedError)
  })
})
