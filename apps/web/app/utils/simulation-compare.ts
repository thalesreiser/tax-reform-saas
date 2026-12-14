import { SIMULATION_SCENARIOS, type SimulationScenario } from "./simulation"
import type { SimulationDetail, StoredResult, YearStatus } from "./simulation-result"

// Comparison of stored simulations (FE-03.3, RF-05) on GET /v1/clients/:id/simulations/compare
// (BE-02.4). Totals arrive as decimal strings; they are compared as text, never added.

/** Item of GET /v1/clients/:id/simulations and of the comparison. */
export type SimulationSummary = Omit<SimulationDetail, "result"> & { profileVersion: number }

/** GET /v1/clients/:id/simulations/compare?ids=a,b (2 to 5 simulations). */
export interface SimulationComparison {
  simulations: SimulationSummary[]
  rows: { scenario: SimulationScenario; year: number; totals: (string | null)[] }[]
}

export const COMPARE_MIN = 2
export const COMPARE_MAX = 5

const DECIMAL = /^-?\d+(\.\d+)?$/

/** Sign of a - b for two decimal strings, digit by digit (no JS number in between). */
export function compareDecimal(a: string, b: string): number {
  if (!DECIMAL.test(a) || !DECIMAL.test(b)) throw new Error("not a decimal")
  const split = (s: string) => {
    const neg = s.startsWith("-")
    const [int = "0", frac = ""] = (neg ? s.slice(1) : s).split(".")
    return { neg, int: int.replace(/^0+(?=\d)/, ""), frac: frac.replace(/0+$/, "") }
  }
  const x = split(a)
  const y = split(b)
  const zero = (p: typeof x) => p.int === "0" && p.frac === ""
  const xn = x.neg && !zero(x)
  const yn = y.neg && !zero(y)
  if (xn !== yn) return xn ? -1 : 1
  let abs = Math.sign(x.int.length - y.int.length)
  if (abs === 0) {
    const width = Math.max(x.frac.length, y.frac.length)
    const xs = x.int + x.frac.padEnd(width, "0")
    const ys = y.int + y.frac.padEnd(width, "0")
    abs = xs === ys ? 0 : xs < ys ? -1 : 1
  }
  return xn ? -abs : abs
}

/** One year of a compared series; years outside the simulation's range have no status. */
export interface CompareCell {
  year: number
  status: YearStatus | null
  /** Only for computed years; pending and failed years never show a number. */
  total: string | null
}

export interface CompareSeries {
  simulation: SimulationSummary
  scenario: SimulationScenario
  cells: CompareCell[]
}

/** Years present in the comparison, in order. */
export const compareYears = (c: SimulationComparison): number[] =>
  [...new Set(c.rows.map((r) => r.year))].sort((a, b) => a - b)

/**
 * One series per simulation and scenario. The comparison has no year status, so the stored result
 * of each simulation (`stored`, in the same order) says which years were computed.
 */
export function compareSeries(
  c: SimulationComparison,
  stored: (StoredResult | null)[],
  years: number[],
): CompareSeries[] {
  return c.simulations.flatMap((simulation, i) =>
    SIMULATION_SCENARIOS.filter((s) => simulation.scenarios.includes(s)).map((scenario) => {
      const result = stored[i]?.scenarios.find((s) => s.scenario === scenario)
      const cells = years.map((year): CompareCell => {
        if (year < simulation.fromYear || year > simulation.toYear) {
          return { year, status: null, total: null }
        }
        const status = result?.years.find((y) => y.year === year)?.status ?? "pending-decision"
        const row = c.rows.find((r) => r.scenario === scenario && r.year === year)
        const total = status === "computed" ? (row?.totals[i] ?? null) : null
        return { year, status, total }
      })
      return { simulation, scenario, cells }
    }),
  )
}

/** Indexes of the series with the lowest total in a year; empty with fewer than two totals. */
export function cheapest(series: CompareSeries[], yearIndex: number): number[] {
  const totals = series.flatMap((s, i) => {
    const total = s.cells[yearIndex]?.total
    return total !== undefined && total !== null && DECIMAL.test(total) ? [{ i, total }] : []
  })
  if (totals.length < 2) return []
  const min = totals.reduce((m, t) => (compareDecimal(t.total, m.total) < 0 ? t : m))
  return totals.filter((t) => compareDecimal(t.total, min.total) === 0).map((t) => t.i)
}
