import { z } from "zod"
import { SIMULATION_SCENARIOS } from "./simulation"
import { TAX_GROUPS, type SimulationDetail, type TaxGroup } from "./simulation-result"

// Calculation memory of a stored simulation (FE-03.5, RF-07): what the stored result records per
// year and tax (base, rate, amount, source, engine tag, rule versions, engine error, notices).
// Nothing is computed here; fields the result does not carry are shown as missing.

const decimal = z.string().nullable().optional()
const line = z.object({
  tax: z.string(),
  base: decimal,
  /** Rate in percent, as text. */
  rate: decimal,
  amount: z.string(),
  source: z.enum(["TAX_LEGACY", "ENGINE"]),
  inTotal: z.boolean(),
})
const engineError = z
  .object({
    kind: z.string(),
    status: z.number().optional(),
    title: z.string().optional(),
    detail: z.string().optional(),
  })
  .optional()
const year = z.object({
  year: z.number().int(),
  status: z.enum(["computed", "pending-decision", "engine-error"]),
  consumption: z.array(line),
  income: z.array(line),
  payroll: z.array(line),
  engineTag: z.string().nullable().optional(),
  engineError,
  provisional: z.boolean().optional(),
  ruleVersions: z.array(z.string()).optional(),
  notices: z.array(z.string()),
})
const memorySchema = z.object({
  scenarios: z.array(
    z.object({
      scenario: z.enum(SIMULATION_SCENARIOS),
      years: z.array(year),
      notices: z.array(z.string()).optional(),
    }),
  ),
})
export type MemoryLine = z.infer<typeof line>
export type MemoryYear = z.infer<typeof year>
export type Memory = z.infer<typeof memorySchema>

/** The memory in the stored result, or null when it is missing or not in the expected shape. */
export function parseMemory(detail: Pick<SimulationDetail, "result">): Memory | null {
  const parsed = memorySchema.safeParse(detail.result)
  return parsed.success ? parsed.data : null
}

/** Lines of a year with their breakdown group (ADR 012), in table order. */
export function memoryLines(y: MemoryYear): { group: TaxGroup; line: MemoryLine }[] {
  const of = (group: TaxGroup): MemoryLine[] => {
    if (group === "current") return y.consumption.filter((l) => l.source === "TAX_LEGACY")
    if (group === "reform") return y.consumption.filter((l) => l.source === "ENGINE")
    return group === "income" ? y.income : y.payroll
  }
  return TAX_GROUPS.flatMap((group) => of(group).map((l) => ({ group, line: l })))
}

const DECIMAL = /^-?\d+(\.\d+)?$/

/** "0.65" -> "0,65%"; the text is only reformatted, never converted to a number. */
export function formatRate(rate: string | null | undefined): string {
  return rate !== undefined && rate !== null && DECIMAL.test(rate) ? `${rate.replace(".", ",")}%` : "–"
}

/** Short text of an engine error as stored, e.g. "problem 422 · Alíquota inválida". */
export function engineErrorText(e: NonNullable<MemoryYear["engineError"]>): string {
  return [e.kind, e.status, e.detail ?? e.title].filter((p) => p !== undefined).join(" · ")
}
