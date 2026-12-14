import type { SimulationScenario } from "./simulation"
import {
  scenarioYears,
  storedResultSchema,
  type SimulationDetail,
  type StoredResult,
  type YearStatus,
} from "./simulation-result"

// Business owner view of a shared simulation (FE-03.4, RF-09), as GET /v1/shared/simulations/:token
// returns it (BE-02.6): the stored result without office, client or profile data.

/** GET /v1/shared/simulations/:token. */
export type SharedSimulation = Omit<SimulationDetail, "id" | "status"> & { expiresAt: string }

/** The stored result, or null when it is not in the expected shape. */
export function parseSharedResult(shared: SharedSimulation): StoredResult | null {
  const parsed = storedResultSchema.safeParse(shared.result)
  return parsed.success ? parsed.data : null
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

/**
 * Compares two decimal strings without converting them to numbers (amounts are never handled as
 * JavaScript numbers). Negative when a < b, zero when equal, positive when a > b; null when either
 * is not a plain decimal.
 */
export function compareDecimal(a: string, b: string): number | null {
  const ma = DECIMAL.exec(a)
  const mb = DECIMAL.exec(b)
  if (ma === null || mb === null) return null
  const parts = (m: RegExpExecArray, width: number) => {
    const int = (m[2] ?? "").replace(/^0+(?=\d)/, "")
    const frac = (m[3] ?? "").padEnd(width, "0")
    const zero = /^0+$/.test(int + frac)
    return { neg: m[1] === "-" && !zero, int, frac }
  }
  const width = Math.max(ma[3]?.length ?? 0, mb[3]?.length ?? 0)
  const x = parts(ma, width)
  const y = parts(mb, width)
  if (x.neg !== y.neg) return x.neg ? -1 : 1
  const dx = x.int + x.frac
  const dy = y.int + y.frac
  const sign =
    x.int.length !== y.int.length
      ? Math.sign(x.int.length - y.int.length)
      : dx < dy
        ? -1
        : dx > dy
          ? 1
          : 0
  return x.neg ? 0 - sign : sign
}

/** Lowest-cost scenario of one year, among the scenarios computed that year. */
export interface YearSummary {
  year: number
  /** Null when no scenario was computed that year: no number is shown. */
  cheapest: { scenario: SimulationScenario; total: string } | null
  /** Every scenario of the year, with its total only when computed. */
  rows: { scenario: SimulationScenario; status: YearStatus; total: string | null }[]
  /** True when some scenario of the year could not be compared (pending or failed). */
  partial: boolean
}

export function yearSummaries(result: StoredResult, years: number[]): YearSummary[] {
  const cells = result.scenarios.map((s) => ({
    scenario: s.scenario,
    cells: scenarioYears(s, years),
  }))
  return years.map((year, i) => {
    const rows = cells.map(({ scenario, cells: list }): YearSummary["rows"][number] => {
      const cell = list[i]
      return {
        scenario,
        status: cell?.status ?? "pending-decision",
        total: cell?.result ? cell.result.total : null,
      }
    })
    let cheapest: YearSummary["cheapest"] = null
    for (const row of rows) {
      if (row.total === null) continue
      if (cheapest === null || (compareDecimal(row.total, cheapest.total) ?? 0) < 0) {
        cheapest = { scenario: row.scenario, total: row.total }
      }
    }
    return { year, cheapest, rows, partial: rows.some((r) => r.total === null) }
  })
}

/** The scenario that costs less in every year with a comparison, if a single one does. */
export function overallCheapest(summaries: YearSummary[]): SimulationScenario | null {
  const winners = new Set(summaries.flatMap((s) => (s.cheapest ? [s.cheapest.scenario] : [])))
  const [only] = winners
  return winners.size === 1 && only !== undefined ? only : null
}
