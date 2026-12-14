import { z } from "zod"
import { SIMULATION_SCENARIOS, SIMULATION_YEARS, type SimulationScenario } from "./simulation"

// Result of a stored simulation (FE-03.2, RF-04/RF-07), as GET /v1/clients/:id/simulations/:id
// returns it (BE-02.4). Amounts arrive as decimal strings and are only formatted here, never added.

const taxLine = z.object({
  tax: z.string(),
  amount: z.string(),
  source: z.enum(["TAX_LEGACY", "ENGINE"]),
  /** False for the 2026 CBS/IBS test amounts, offset or waived (LC 214/2025, art. 348). */
  inTotal: z.boolean(),
})
const yearResult = z.object({
  year: z.number().int(),
  status: z.enum(["computed", "pending-decision", "engine-error"]),
  consumption: z.array(taxLine),
  income: z.array(taxLine),
  payroll: z.array(taxLine),
  total: z.string(),
  notices: z.array(z.string()),
})
const scenarioResult = z.object({
  scenario: z.enum(SIMULATION_SCENARIOS),
  status: z.enum(["computed", "pending-decision"]),
  years: z.array(yearResult),
  notices: z.array(z.string()).optional(),
})
export const storedResultSchema = z.object({
  scenarios: z.array(scenarioResult),
  notices: z.array(z.string()),
})
export type TaxLine = z.infer<typeof taxLine>
export type YearResult = z.infer<typeof yearResult>
export type YearStatus = YearResult["status"]
export type StoredResult = z.infer<typeof storedResultSchema>

/** GET /v1/clients/:id/simulations/:simulationId (BE-02.4). */
export interface SimulationDetail {
  id: string
  status: "done" | "failed"
  label: string | null
  scenarios: SimulationScenario[]
  fromYear: number
  toYear: number
  engineTags: string[]
  ruleVersions: string[]
  provisional: boolean
  createdAt: string
  result: Record<string, unknown> | null
}

/** The stored result, or null when it is missing or not in the expected shape. */
export function parseResult(detail: SimulationDetail): StoredResult | null {
  const parsed = storedResultSchema.safeParse(detail.result)
  return parsed.success ? parsed.data : null
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const DECIMAL = /^-?\d+(\.\d+)?$/
const isDecimal = (s: string): s is `${number}` => DECIMAL.test(s)

/** "1234.5" -> "R$ 1.234,50". The string is formatted as is, without a JS number in between. */
export function formatMoney(amount: string): string {
  return isDecimal(amount) ? money.format(amount) : "–"
}

/** Years of the simulated range, in order. */
export const rangeYears = (d: Pick<SimulationDetail, "fromYear" | "toYear">): number[] =>
  SIMULATION_YEARS.filter((y) => y >= d.fromYear && y <= d.toYear)

/** One column of a scenario table: a computed year, or a year that must not show a number. */
export interface YearCell {
  year: number
  status: YearStatus
  result: YearResult | null
}

/** Every year of the range for a scenario; a scenario pending decision has no year results. */
export function scenarioYears(
  scenario: StoredResult["scenarios"][number],
  years: number[],
): YearCell[] {
  return years.map((year) => {
    const found = scenario.years.find((y) => y.year === year) ?? null
    const status = found?.status ?? "pending-decision"
    return { year, status, result: status === "computed" ? found : null }
  })
}

/** Groups of the breakdown, consumption apart from income and payroll taxes (ADR 012). */
export const TAX_GROUPS = ["current", "reform", "income", "payroll"] as const
export type TaxGroup = (typeof TAX_GROUPS)[number]

export function groupLines(y: YearResult, group: TaxGroup): TaxLine[] {
  if (group === "current") return y.consumption.filter((l) => l.source === "TAX_LEGACY")
  if (group === "reform") return y.consumption.filter((l) => l.source === "ENGINE")
  return group === "income" ? y.income : y.payroll
}

/** Rows of one group across the years: each tax once, in first-seen order. */
export function groupTaxes(cells: YearCell[], group: TaxGroup): string[] {
  const taxes = cells.flatMap((c) =>
    c.result ? groupLines(c.result, group).map((l) => l.tax) : [],
  )
  return [...new Set(taxes)]
}

/** Line of `tax` in a group for a year, if any. */
export const findLine = (cell: YearCell, group: TaxGroup, tax: string): TaxLine | undefined =>
  cell.result ? groupLines(cell.result, group).find((l) => l.tax === tax) : undefined

/**
 * Chart series: the total of each scenario per year. Only computed years get a value (converted to
 * a number for drawing, no arithmetic); pending and failed years stay as gaps.
 */
export function chartSeries(
  result: StoredResult,
  years: number[],
  name: (s: SimulationScenario) => string,
): { nome: string; valores: (number | null)[] }[] {
  return result.scenarios.map((s) => ({
    nome: name(s.scenario),
    valores: scenarioYears(s, years).map((c) => (c.result ? Number(c.result.total) : null)),
  }))
}

/** Every notice of the result, without repeats. */
export function allNotices(result: StoredResult): string[] {
  const list = [
    ...result.notices,
    ...result.scenarios.flatMap((s) => [
      ...(s.notices ?? []),
      ...s.years.flatMap((y) => y.notices),
    ]),
  ]
  return [...new Set(list)]
}
