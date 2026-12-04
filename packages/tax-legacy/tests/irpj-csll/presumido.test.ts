import { describe, expect, it } from "vitest"
import {
  IRPJ_CSLL_PRESUMIDO_INCREASE_NOTICE,
  calculateIrpjCsllPresumido,
  dec,
  format,
  type PresumidoActivity,
  type PresumidoInput,
} from "../../src/index.js"

// Fictional cases computed by hand from the law; the accountant's golden cases arrive in MOT-02.7.
// Presumption: Lei 9.249/1995, arts. 15 and 20. IRPJ 15% + 10% above R$ 60,000 per quarter
// (Lei 9.249/1995, art. 3º; Lei 9.430/1996, arts. 1º and 4º). CSLL 9% (Lei 7.689/1988, art. 3º, III).
// From 2026: +10% on the presumption percentages over the revenue above R$ 1,250,000 per quarter
// (LC 224/2025, art. 4º, § 4º, VII); IRPJ from 2026-01-01, CSLL from 2026-04-01 (nonagesimal).

function run(
  year: number,
  quarter: 1 | 2 | 3 | 4,
  revenues: Partial<Record<PresumidoActivity, string>>,
  otherIncome?: string,
) {
  const input: PresumidoInput = {
    year,
    quarter,
    revenues: Object.entries(revenues).map(([activity, amount]) => ({
      activity: activity as PresumidoActivity,
      amount: dec(amount),
    })),
    ...(otherIncome === undefined ? {} : { otherIncome: dec(otherIncome) }),
  }
  const r = calculateIrpjCsllPresumido(input)
  return {
    irpjBase: format(r.irpj.base, 2),
    irpj: format(r.irpj.amount, 2),
    surcharge: format(r.irpj.surcharge, 2),
    irpjTotal: format(r.irpj.total, 2),
    csllBase: format(r.csll.base, 2),
    csll: format(r.csll.amount, 2),
    result: r,
  }
}

describe("calculateIrpjCsllPresumido", () => {
  it("services at 32% with other income added in full and the IRPJ surcharge", () => {
    // base 300,000 × 32% + 10,000 = 106,000; IRPJ 15,900; surcharge (106,000 − 60,000) × 10% = 4,600
    const r = run(2025, 3, { SERVICES: "300000.00" }, "10000.00")
    expect(r).toMatchObject({
      irpjBase: "106000.00",
      irpj: "15900.00",
      surcharge: "4600.00",
      irpjTotal: "20500.00",
      csllBase: "106000.00",
      csll: "9540.00",
    })
  })

  it("commerce at 8% / 12% below the surcharge limit", () => {
    const r = run(2025, 1, { COMMERCE_INDUSTRY: "500000.00" })
    expect(r).toMatchObject({
      irpjBase: "40000.00",
      irpj: "6000.00",
      surcharge: "0.00",
      irpjTotal: "6000.00",
      csllBase: "60000.00",
      csll: "5400.00",
    })
  })

  it("fuel resale at 1.6% / 12%", () => {
    const r = run(2025, 2, { FUEL_RESALE: "1000000.00" })
    expect(r).toMatchObject({ irpjBase: "16000.00", irpj: "2400.00", csllBase: "120000.00" })
    expect(r.csll).toBe("10800.00")
  })

  it("passenger transport at 16% / 12%", () => {
    const r = run(2025, 4, { PASSENGER_TRANSPORT: "100000.00" })
    expect(r).toMatchObject({ irpjBase: "16000.00", irpj: "2400.00", csllBase: "12000.00" })
    expect(r.csll).toBe("1080.00")
  })

  it("2026 Q1: LC 224 increase applies to IRPJ only (CSLL still in the nonagesimal wait)", () => {
    // IRPJ base 1,250,000 × 32% + 750,000 × 35.2% = 400,000 + 264,000 = 664,000
    const r = run(2026, 1, { SERVICES: "2000000.00" })
    expect(r).toMatchObject({
      irpjBase: "664000.00",
      irpj: "99600.00",
      surcharge: "60400.00",
      irpjTotal: "160000.00",
      csllBase: "640000.00",
      csll: "57600.00",
    })
    expect(r.result.notices).toContain(IRPJ_CSLL_PRESUMIDO_INCREASE_NOTICE)
  })

  it("2026 Q2: LC 224 increase applies to both", () => {
    const r = run(2026, 2, { SERVICES: "2000000.00" })
    expect(r).toMatchObject({ irpjBase: "664000.00", csllBase: "664000.00", csll: "59760.00" })
  })

  it("2026 mixed activities: the excess is split in proportion to each activity's revenue", () => {
    // excess 750,000 of 2,000,000 = 37.5%
    // commerce: 937,500 × 8% + 562,500 × 8.8% = 124,500; services: 312,500 × 32% + 187,500 × 35.2% = 166,000
    // CSLL: 937,500 × 12% + 562,500 × 13.2% = 186,750; services 166,000 → 352,750 × 9% = 31,747.50
    const r = run(2026, 2, { COMMERCE_INDUSTRY: "1500000.00", SERVICES: "500000.00" })
    expect(r).toMatchObject({
      irpjBase: "290500.00",
      irpj: "43575.00",
      surcharge: "23050.00",
      irpjTotal: "66625.00",
      csllBase: "352750.00",
      csll: "31747.50",
    })
  })

  it("2026 at or below R$ 1,250,000 in the quarter: no increase and no notice", () => {
    const r = run(2026, 3, { SERVICES: "1250000.00" })
    expect(r).toMatchObject({ irpjBase: "400000.00", csllBase: "400000.00" })
    expect(r.result.notices).not.toContain(IRPJ_CSLL_PRESUMIDO_INCREASE_NOTICE)
  })

  it("records rule versions and sources", () => {
    const r = run(2026, 2, { SERVICES: "2000000.00" }).result
    expect(r.ruleVersions).toEqual(
      expect.arrayContaining([
        "irpj.presumido.percent@1996-01-01",
        "irpj.presumido.increase@2026-01-01",
        "csll.presumido.increase@2026-04-01",
        "irpj.rate@1996-01-01",
        "csll.rate@2003-09-01",
      ]),
    )
    expect(r.sources.length).toBeGreaterThan(0)
  })

  it("rejects negative amounts and invalid quarters", () => {
    expect(() => run(2025, 1, { SERVICES: "-1.00" })).toThrow(RangeError)
    expect(() => run(2025, 1, { SERVICES: "1.00" }, "-1.00")).toThrow(RangeError)
    expect(() => run(2025, 5 as 1, { SERVICES: "1.00" })).toThrow(RangeError)
  })
})
