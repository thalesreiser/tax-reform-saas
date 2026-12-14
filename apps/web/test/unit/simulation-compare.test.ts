import { describe, expect, it } from "vitest"
import {
  cheapest,
  compareDecimal,
  compareSeries,
  compareYears,
} from "../../app/utils/simulation-compare"
import { parseResult } from "../../app/utils/simulation-result"
import { COMPARISON, SIMPLES } from "../nuxt/fixtures/simulation-compare"
import { SIMULATION } from "../nuxt/fixtures/simulation-result"

const stored = [parseResult(SIMULATION), parseResult(SIMPLES)]
const years = compareYears(COMPARISON)
const series = compareSeries(COMPARISON, stored, years)

describe("compareDecimal", () => {
  it.each([
    ["1", "2", -1],
    ["10.5", "9.99", 1],
    ["0100.10", "100.1", 0],
    ["-3", "2", -1],
    ["-3.5", "-3.25", -1],
    ["-0.00", "0", 0],
    ["99999999999999999999.01", "99999999999999999999.02", -1],
  ])("%s vs %s", (a, b, sign) => {
    expect(compareDecimal(a, b)).toBe(sign)
  })

  it("rejects text that is not a decimal", () => {
    expect(() => compareDecimal("1e3", "1")).toThrow()
  })
})

describe("compareSeries", () => {
  it("has one series per simulation and scenario over the years of the comparison", () => {
    expect(years).toEqual([2026, 2027, 2028])
    expect(series.map((s) => s.scenario)).toEqual([
      "simples_hybrid",
      "lucro_presumido",
      "simples_nacional",
    ])
  })

  it("never shows a total for pending, failed or out-of-range years", () => {
    const [hybrid, presumido, simples] = series
    expect(hybrid?.cells.every((c) => c.total === null)).toBe(true)
    expect(presumido?.cells.map((c) => c.total)).toEqual(["56300.00", null, "138800.10"])
    expect(presumido?.cells[1]?.status).toBe("engine-error")
    expect(simples?.cells.map((c) => c.status)).toEqual(["computed", "pending-decision", null])
    expect(simples?.cells.map((c) => c.total)).toEqual(["41000.00", null, null])
  })

  it("shows nothing when the stored result cannot be read", () => {
    const blind = compareSeries(COMPARISON, [null, null], years)
    expect(blind.every((s) => s.cells.every((c) => c.total === null))).toBe(true)
  })
})

describe("cheapest", () => {
  it("marks the lowest total of a year among at least two totals", () => {
    expect(cheapest(series, 0)).toEqual([2])
    expect(cheapest(series, 2)).toEqual([])
  })
})
