import { TRANSITION_YEARS } from "@trs/shared-types"
import { SIMULATION_SCENARIOS, type SimulationScenario } from "../db/schema.js"

/** Year status as stored by @trs/simulation; scenario-level "pending-decision" applies to all years. */
export const COMPARE_YEAR_STATUSES = ["computed", "pending-decision", "engine-error"] as const
export type CompareYearStatus = (typeof COMPARE_YEAR_STATUSES)[number]

export interface CompareRow {
  scenario: SimulationScenario
  year: number
  /** Total per simulation as stored (unchanged since BE-02.4); read it with `statuses`. */
  totals: (string | null)[]
  /** Year status per simulation; null when not simulated or not recorded (BE-02.4b). */
  statuses: (CompareYearStatus | null)[]
}

interface StoredYear {
  year?: unknown
  status?: unknown
  total?: unknown
}
interface StoredScenario {
  scenario?: unknown
  status?: unknown
  years?: StoredYear[]
}

const isStatus = (v: unknown): v is CompareYearStatus =>
  (COMPARE_YEAR_STATUSES as readonly unknown[]).includes(v)

/**
 * Rows of the compare endpoint: one per scenario and year with a total in at least one simulation.
 * Results are read defensively, since stored rows of every format version must stay readable.
 */
export function compareRows(results: readonly (Record<string, unknown> | null)[]): CompareRow[] {
  const stored = results.map((r) =>
    Array.isArray(r?.scenarios) ? (r.scenarios as StoredScenario[]) : [],
  )
  const out: CompareRow[] = []
  for (const scenario of SIMULATION_SCENARIOS) {
    for (const year of TRANSITION_YEARS) {
      const totals: (string | null)[] = []
      const statuses: (CompareYearStatus | null)[] = []
      for (const list of stored) {
        const found = list.find((s) => s.scenario === scenario)
        const y = found?.years?.find((v) => v.year === year)
        totals.push(typeof y?.total === "string" ? y.total : null)
        if (y !== undefined) statuses.push(isStatus(y.status) ? y.status : null)
        else statuses.push(found?.status === "pending-decision" ? "pending-decision" : null)
      }
      if (totals.some((t) => t !== null)) out.push({ scenario, year, totals, statuses })
    }
  }
  return out
}
