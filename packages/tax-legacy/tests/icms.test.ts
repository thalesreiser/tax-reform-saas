import { describe, expect, it } from "vitest"
import {
  BRAZILIAN_UFS,
  ICMS_INTERNAL_RATE,
  ICMS_STATE_RULES,
  NoRuleInForceError,
  calculateIcms,
  dec,
  format,
  icmsBaseFromNetPrice,
  icmsRate,
  resolveRule,
} from "../src/index.js"

// Fictional operations and amounts; only the rates come from the law.
describe("ICMS internal rate table", () => {
  it("has a version in force on 2026-06-01 for each of the 27 UFs, each with a legal source", () => {
    expect(BRAZILIAN_UFS).toHaveLength(27)
    for (const uf of BRAZILIAN_UFS) {
      const rule = resolveRule(ICMS_INTERNAL_RATE[uf], "2026-06-01")
      expect(rule.source.norm).not.toBe("")
      expect(dec(rule.value.rate).greaterThan(0)).toBe(true)
    }
  })

  it("switches Alagoas from 19% to 20.5% on 2026-04-01", () => {
    expect(format(icmsRate({ date: "2026-03-31", origin: "AL", destination: "AL" }).rate, 4)).toBe(
      "19.0000",
    )
    expect(format(icmsRate({ date: "2026-04-01", origin: "AL", destination: "AL" }).rate, 4)).toBe(
      "20.5000",
    )
  })

  it("does not model dates before 2026", () => {
    expect(() => icmsRate({ date: "2025-12-31", origin: "SP", destination: "SP" })).toThrow(
      NoRuleInForceError,
    )
  })
})

describe("icmsRate (interstate)", () => {
  it.each([
    ["SP", "BA", "7.0000"], // South/Southeast to Northeast
    ["MG", "ES", "7.0000"], // Espírito Santo is a destination of the 7% rate
    ["RS", "GO", "7.0000"], // South to Center-West
    ["BA", "SP", "12.0000"], // Northeast to Southeast
    ["MG", "RJ", "12.0000"], // within South/Southeast
    ["ES", "MG", "12.0000"], // Espírito Santo is not an origin of the 7% rate
    ["AM", "PA", "12.0000"], // within North
  ])("%s -> %s uses %s%%", (origin, destination, expected) => {
    const rate = icmsRate({ date: "2026-06-01", origin, destination })
    expect(format(rate.rate, 4)).toBe(expected)
    expect(rate.rule.source.norm).toBe("Resolução do Senado Federal 22/1989")
  })

  it("uses 4% for imported goods in any interstate operation", () => {
    const rate = icmsRate({ date: "2026-06-01", origin: "SP", destination: "BA", imported: true })
    expect(format(rate.rate, 4)).toBe("4.0000")
    expect(rate.rule.source.norm).toBe("Resolução do Senado Federal 13/2012")
  })

  it("ignores the imported flag in an internal operation", () => {
    const rate = icmsRate({ date: "2026-06-01", origin: "SP", destination: "SP", imported: true })
    expect(format(rate.rate, 4)).toBe("18.0000")
  })

  it("rejects an unknown UF", () => {
    expect(() => icmsRate({ date: "2026-06-01", origin: "XX", destination: "SP" })).toThrow(
      "UF inválida",
    )
  })
})

describe("calculateIcms", () => {
  it("computes an internal sale in SP at 18%", () => {
    const result = calculateIcms({
      date: "2026-06-01",
      origin: "SP",
      destination: "SP",
      base: dec("1000"),
    })
    expect(result.tax).toBe("ICMS")
    expect(format(result.amount, 2)).toBe("180.00")
    expect(result.ruleVersions).toEqual(["icms.internal-rate.SP@2026-01-01"])
  })

  it("computes an interstate sale SP -> BA at 7%", () => {
    const result = calculateIcms({
      date: "2026-06-01",
      origin: "SP",
      destination: "BA",
      base: dec("2500.30"),
    })
    expect(format(result.amount, 2)).toBe("175.02") // 175.021
    expect(result.ruleVersions).toEqual(["icms.interstate-rate@2026-01-01"])
  })

  it("computes an imported good PR -> SP at 4%", () => {
    const result = calculateIcms({
      date: "2026-06-01",
      origin: "PR",
      destination: "SP",
      base: dec("1000"),
      imported: true,
    })
    expect(format(result.amount, 2)).toBe("40.00")
  })

  it("warns that ST, DIFAL and state benefits are not covered yet", () => {
    const result = calculateIcms({
      date: "2026-06-01",
      origin: "SP",
      destination: "BA",
      base: dec("100"),
    })
    expect(result.coverage).toEqual([
      { kind: "st", uf: "SP", message: expect.stringContaining("ICMS-ST") },
      { kind: "benefit", uf: "SP", message: expect.stringContaining("benefícios fiscais") },
      { kind: "st", uf: "BA", message: expect.stringContaining("ICMS-ST") },
      { kind: "benefit", uf: "BA", message: expect.stringContaining("benefícios fiscais") },
      { kind: "difal", uf: "BA", message: expect.stringContaining("DIFAL") },
    ])
    expect(result.notices).toEqual(expect.arrayContaining(result.coverage.map((c) => c.message)))
  })

  it("does not warn about DIFAL in an internal operation", () => {
    const result = calculateIcms({
      date: "2026-06-01",
      origin: "MG",
      destination: "MG",
      base: dec("100"),
    })
    expect(result.coverage.map((c) => c.kind)).toEqual(["st", "benefit"])
  })

  it("has no state rules registered yet (RS and SP come in MOT-02.11 to MOT-02.13)", () => {
    expect(Object.keys(ICMS_STATE_RULES)).toEqual([])
  })
})

describe("icmsBaseFromNetPrice (ICMS por dentro)", () => {
  it("grosses up a net price so the ICMS is part of its own base", () => {
    // 820 ÷ (1 − 0.18) = 1000.00; 1000.00 × 18% = 180.00
    const base = icmsBaseFromNetPrice(dec("820"), dec("18"))
    expect(format(base, 2)).toBe("1000.00")
    const result = calculateIcms({ date: "2026-06-01", origin: "SP", destination: "SP", base })
    expect(format(result.amount, 2)).toBe("180.00")
  })

  it("rounds the base half-even to 2 places", () => {
    // 100 ÷ 0.83 = 120.4819… → 120.48; ICMS 120.48 × 17% = 20.4816 → 20.48; net 100.00
    expect(format(icmsBaseFromNetPrice(dec("100"), dec("17")), 2)).toBe("120.48")
  })

  it("rejects a rate of 100% or more", () => {
    expect(() => icmsBaseFromNetPrice(dec("100"), dec("100"))).toThrow(RangeError)
  })
})
