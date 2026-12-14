import { describe, expect, it } from "vitest"
import {
  compareDecimal,
  overallCheapest,
  parseSharedResult,
  yearSummaries,
} from "../../app/utils/shared-simulation"
import { rangeYears } from "../../app/utils/simulation-result"
import { SHARED } from "../nuxt/fixtures/shared-simulation"

describe("compareDecimal", () => {
  it.each([
    ["1.5", "1.50", 0],
    ["9.99", "10", -1],
    ["100", "99.999", 1],
    ["-2", "1", -1],
    ["-2", "-10", 1],
    ["-0.00", "0", 0],
    ["0007.1", "7.09", 1],
  ])("compares %s with %s", (a, b, expected) => {
    expect(compareDecimal(a, b)).toBe(expected)
  })

  it("refuses values that are not plain decimals", () => {
    expect(compareDecimal("1e3", "1")).toBeNull()
    expect(compareDecimal("1", "")).toBeNull()
  })
})

describe("year summaries", () => {
  const result = parseSharedResult(SHARED)
  if (result === null) throw new Error("fixture does not parse")
  const summaries = yearSummaries(result, rangeYears(SHARED))

  it("picks the lowest computed total per year and flags partial comparisons", () => {
    expect(summaries.map((s) => s.cheapest)).toEqual([
      { scenario: "lucro_presumido", total: "56300.00" },
      null,
      { scenario: "lucro_presumido", total: "138800.10" },
    ])
    expect(summaries.every((s) => s.partial)).toBe(true)
  })

  it("never carries a total for pending or failed years", () => {
    const failed = summaries[1]?.rows.find((r) => r.scenario === "lucro_presumido")
    expect(failed).toEqual({ scenario: "lucro_presumido", status: "engine-error", total: null })
    const pending = summaries[0]?.rows.find((r) => r.scenario === "simples_hybrid")
    expect(pending?.total).toBeNull()
  })

  it("names a single winner only when one scenario wins every compared year", () => {
    expect(overallCheapest(summaries)).toBe("lucro_presumido")
    const [first, , third] = summaries
    if (first === undefined || third === undefined) throw new Error("three years")
    const mixed = [first, { ...third, cheapest: { scenario: "lucro_real" as const, total: "1" } }]
    expect(overallCheapest(mixed)).toBeNull()
    expect(overallCheapest([])).toBeNull()
  })

  it("rejects a result in an unexpected shape", () => {
    expect(parseSharedResult({ ...SHARED, result: { scenarios: "x" } })).toBeNull()
  })
})
