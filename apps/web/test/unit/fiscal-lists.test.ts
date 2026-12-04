import { describe, expect, it } from "vitest"
import {
  emptyBenefit,
  emptyPurchase,
  emptyStProduct,
  listsSchema,
  stTotalOk,
  toListLines,
  toListsState,
} from "../../app/utils/fiscal-lists"

const t = (key: string) => key
const STORED = {
  creditablePurchases: [{ category: "energy" as const, description: null, amount: "1234.50" }],
  stProducts: [{ ncm: "22030000", cest: "0302100", description: "Produto", sharePercent: "12.5" }],
  stateBenefits: [{ uf: "SP" as const, code: null, description: "Teste", legalReference: "D 1" }],
}

describe("purchases, ST products and state benefits", () => {
  it("round-trips API lines through the form state", () => {
    const state = toListsState(STORED)
    expect(state.creditablePurchases[0]?.amount).toBe("1.234,50")
    expect(state.stProducts[0]?.sharePercent).toBe("12,5")
    expect(state.stateBenefits[0]?.code).toBe("")
    expect(toListLines(state)).toEqual(STORED)
  })

  it("strips code punctuation and blanks", () => {
    const st = { ...emptyStProduct(), ncm: "2203.00.00", cest: "", sharePercent: "10" }
    const lines = toListLines({ creditablePurchases: [], stProducts: [st], stateBenefits: [] })
    expect(lines.stProducts).toEqual([
      { ncm: "22030000", cest: null, description: null, sharePercent: "10" },
    ])
  })

  it("caps the ST shares at 100 % with exact decimals", () => {
    expect(stTotalOk(["60", "40"])).toBe(true)
    expect(stTotalOk(["60", "40,0001"])).toBe(false)
    expect(stTotalOk([])).toBe(true)
  })
})

describe("lists validation", () => {
  const schema = listsSchema(t)
  const ok = (patch: Record<string, unknown>) =>
    schema.safeParse({
      creditablePurchases: [{ ...emptyPurchase(), amount: "10,00" }],
      stProducts: [{ ...emptyStProduct(), ncm: "22030000", sharePercent: "10" }],
      stateBenefits: [{ uf: "RJ", code: "", description: "Benefício", legalReference: "Lei 1" }],
      ...patch,
    }).success

  it("accepts valid lines and empty lists", () => {
    expect(ok({})).toBe(true)
    expect(ok({ creditablePurchases: [], stProducts: [], stateBenefits: [] })).toBe(true)
  })

  it.each([
    [{ creditablePurchases: [{ ...emptyPurchase(), amount: "" }] }],
    [{ creditablePurchases: [{ ...emptyPurchase(), amount: "1,234" }] }],
    [{ stProducts: [{ ...emptyStProduct(), ncm: "2203", sharePercent: "1" }] }],
    [{ stProducts: [{ ...emptyStProduct(), ncm: "22030000", cest: "12", sharePercent: "1" }] }],
    [{ stProducts: [{ ...emptyStProduct(), ncm: "22030000", sharePercent: "100,5" }] }],
    [{ stateBenefits: [{ ...emptyBenefit(), description: "x", legalReference: "y" }] }],
    [{ stateBenefits: [{ ...emptyBenefit(), uf: "SP", legalReference: "y" }] }],
  ])("rejects %o", (patch) => expect(ok(patch)).toBe(false))

  it("rejects ST shares above 100 in total", () => {
    const line = { ...emptyStProduct(), ncm: "22030000", sharePercent: "60" }
    expect(ok({ stProducts: [line, line] })).toBe(false)
  })
})
