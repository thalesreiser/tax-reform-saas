import { describe, expect, it } from "vitest"
import { compareRows } from "../src/simulations/compare.js"

// Stored result shapes only; amounts are example values.
const presumido = {
  scenarios: [
    {
      scenario: "lucro_presumido",
      status: "computed",
      years: [
        { year: 2026, status: "computed", total: "100.00" },
        { year: 2027, status: "engine-error", total: "40.00" },
      ],
    },
    { scenario: "simples_hybrid", status: "pending-decision", years: [], notices: [] },
  ],
}
const simples = {
  scenarios: [
    {
      scenario: "simples_nacional",
      status: "computed",
      years: [
        { year: 2026, status: "computed", total: "80.00" },
        { year: 2027, status: "pending-decision", total: "12.00" },
      ],
    },
  ],
}

describe("compareRows (BE-02.4b)", () => {
  it("keeps the totals and adds the year status of each simulation", () => {
    const rows = compareRows([presumido, simples])
    expect(rows).toContainEqual({
      scenario: "lucro_presumido",
      year: 2027,
      totals: ["40.00", null],
      statuses: ["engine-error", null],
    })
    expect(rows).toContainEqual({
      scenario: "simples_nacional",
      year: 2027,
      totals: [null, "12.00"],
      statuses: [null, "pending-decision"],
    })
    expect(rows).toContainEqual({
      scenario: "lucro_presumido",
      year: 2026,
      totals: ["100.00", null],
      statuses: ["computed", null],
    })
  })

  it("leaves out rows with no total and tolerates failed runs (null result)", () => {
    const rows = compareRows([null, presumido])
    expect(rows.some((r) => r.scenario === "simples_hybrid")).toBe(false)
    expect(rows.every((r) => r.totals[0] === null && r.statuses[0] === null)).toBe(true)
  })

  it("reports a scenario pending a decision for every year when it has no years", () => {
    const hybrid = {
      scenarios: [
        { scenario: "simples_hybrid", status: "pending-decision", years: [] },
      ],
    }
    const withTotal = {
      scenarios: [
        {
          scenario: "simples_hybrid",
          status: "computed",
          years: [{ year: 2026, status: "computed", total: "5.00" }],
        },
      ],
    }
    const rows = compareRows([hybrid, withTotal])
    expect(rows).toEqual([
      {
        scenario: "simples_hybrid",
        year: 2026,
        totals: [null, "5.00"],
        statuses: ["pending-decision", "computed"],
      },
    ])
  })

  it("treats a stored year without status (older rows) as unknown", () => {
    const old = {
      scenarios: [{ scenario: "lucro_real", years: [{ year: 2026, total: "9.00" }] }],
    }
    expect(compareRows([old, null])).toEqual([
      { scenario: "lucro_real", year: 2026, totals: ["9.00", null], statuses: [null, null] },
    ])
  })
})
