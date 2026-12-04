import { describe, expect, it } from "vitest"
import {
  type SalesMixLine,
  classTribItems,
  emptyRow,
  mixBasis,
  mixSchema,
  sharesTotalOk,
  toLines,
  toRows,
} from "../../app/utils/fiscal-mix"

const t = (key: string) => key
const GOODS: SalesMixLine = {
  operationType: "goods",
  ncm: "22030000",
  nbs: null,
  description: "Produto fictício",
  sharePercent: "60.5",
  amount: null,
  cst: "000",
  cClassTrib: "000001",
  destination: "intrastate",
}
const SERVICES: SalesMixLine = {
  ...GOODS,
  operationType: "services",
  ncm: null,
  nbs: "101011000",
  description: null,
  sharePercent: "39.5",
  destination: "interstate",
}

describe("sales mix rows", () => {
  it("round-trips API lines through the form rows", () => {
    const rows = toRows([GOODS, SERVICES])
    expect(rows[0]).toMatchObject({ code: "22030000", value: "60,5" })
    expect(rows[1]).toMatchObject({ code: "101011000", description: "" })
    expect(toLines(rows, "share")).toEqual([GOODS, SERVICES])
  })

  it("sends the value on the chosen basis and strips code punctuation", () => {
    const row = { ...emptyRow(), operationType: "services" as const, code: "1.0101.10.00" }
    Object.assign(row, { value: "1.234,56" })
    expect(toLines([row], "amount")[0]).toMatchObject({
      nbs: "101011000",
      ncm: null,
      amount: "1234.56",
      sharePercent: null,
      cst: null,
      cClassTrib: null,
    })
  })

  it("detects the basis of a stored mix", () => {
    expect(mixBasis([GOODS])).toBe("share")
    expect(mixBasis([{ ...GOODS, sharePercent: null, amount: "10.00" }])).toBe("amount")
  })

  it("totals shares as decimals within 0,01", () => {
    expect(sharesTotalOk(["33,3333", "33,3333", "33,3334"])).toBe(true)
    expect(sharesTotalOk(["50", "49,99"])).toBe(true)
    expect(sharesTotalOk(["50", "49,98"])).toBe(false)
  })

  it("flattens the CST list into cClassTrib items", () => {
    const items = classTribItems([
      { codigo: "000", classificacoesTributarias: [{ codigo: "000001", descricao: "Tributo" }] },
      { codigo: "410" },
    ])
    expect(items).toEqual([{ codigo: "000001", descricao: "Tributo", cst: "000" }])
  })
})

describe("sales mix validation", () => {
  const schema = mixSchema(t)
  const ok = (basis: "share" | "amount", rows: Record<string, string>[]) =>
    schema.safeParse({ mixBasis: basis, salesMix: rows.map((r) => ({ ...emptyRow(), ...r })) })
      .success

  it("accepts shares totalling 100 and amounts", () => {
    expect(ok("share", [{ value: "60" }, { value: "40", operationType: "services" }])).toBe(true)
    expect(ok("amount", [{ value: "1.000,00", code: "2203.00.00" }])).toBe(true)
    expect(ok("share", [])).toBe(true)
  })

  it.each([
    ["share", [{ value: "60" }, { value: "30" }]],
    ["share", [{ value: "100,00001" }]],
    ["amount", [{ value: "10,123" }]],
    ["amount", [{ value: "" }]],
    ["amount", [{ value: "1", code: "1234567" }]],
    ["amount", [{ value: "1", code: "22030000", operationType: "services" }]],
    ["amount", [{ value: "1", cClassTrib: "12345" }]],
  ] as const)("rejects %s %o", (basis, rows) => expect(ok(basis, [...rows])).toBe(false))
})
