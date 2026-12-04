import { z } from "zod"
import { errorStatus, type Translate } from "./auth"
import type { StepId } from "./fiscal-profile"

// Simulation form (FE-03.1, RF-04/RF-05). The request shape below is a proposal: the endpoint
// (BE-02.4) and the orchestrator (MOT-03.2) do not exist yet, so the integration is pending.

/** Scenarios RF-05 compares; "simples_hybrid" is Simples with IBS/CBS outside the DAS. */
export const SIMULATION_SCENARIOS = [
  "simples_nacional", "simples_hybrid", "lucro_presumido", "lucro_real",
] as const // prettier-ignore
export type SimulationScenario = (typeof SIMULATION_SCENARIOS)[number]

/** Transition years the simulation covers (RF-04). */
export const SIMULATION_YEARS = [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033] as const

/** Proposed body of POST /v1/clients/:id/simulations (pending BE-02.4). */
export interface SimulationRequest {
  /** Profile version simulated, so a profile edited meanwhile is rejected (412). */
  profileVersion: number
  scenarios: SimulationScenario[]
  fromYear: number
  toYear: number
  label: string | null
}

/** Proposed response: the stored simulation, opened by the results page (FE-03.2). */
export interface SimulationCreated {
  id: string
  status: "queued" | "running" | "done" | "failed"
  createdAt: string
}

/** GET /v1/clients/:id/fiscal-profile/completeness (BE-02.3). */
export interface ProfileCompleteness {
  complete: boolean
  needs: Record<string, { field: string; problem: "missing" | "invalid" | "unconfirmed" }[]>
}

const FIELD_STEPS: Record<string, StepId> = {
  regime: "regime",
  mainCnae: "activity",
  uf: "activity",
  municipalityCode: "activity",
  presumptionActivity: "activity",
  revenue12m: "revenue",
  rbt12: "revenue",
  simplesAnnex: "revenue",
  accountingProfit12m: "profit",
  payroll12m: "payroll",
  proLabore12m: "payroll",
  salesMix: "sales",
}

/** Wizard steps that still hold a missing or invalid field, in wizard order, without repeats. */
export function pendingSteps(c: ProfileCompleteness): StepId[] {
  const order: StepId[] = ["regime", "activity", "revenue", "profit", "payroll", "sales"]
  const found = new Set<StepId>()
  for (const issues of Object.values(c.needs)) {
    for (const issue of issues) {
      const step = FIELD_STEPS[issue.field.replace(/[[.].*$/, "")]
      if (step) found.add(step)
    }
  }
  return order.filter((s) => found.has(s))
}

/** Scenarios offered by default: every scenario (the comparison of RF-05). */
export const defaultScenarios = (): SimulationScenario[] => [...SIMULATION_SCENARIOS]

export const simulationSchema = (t: Translate) =>
  z
    .object({
      scenarios: z.array(z.enum(SIMULATION_SCENARIOS)).min(1, t("simulation.validation.scenarios")),
      fromYear: z.number().int(),
      toYear: z.number().int(),
      label: z.string().max(120, t("simulation.validation.label")),
    })
    .refine((s) => s.fromYear <= s.toYear, {
      message: t("simulation.validation.years"),
      path: ["toYear"],
    })

export type SimulationState = z.input<ReturnType<typeof simulationSchema>>

export function simulationRequest(s: SimulationState, profileVersion: number): SimulationRequest {
  const label = s.label.trim()
  return {
    profileVersion,
    scenarios: SIMULATION_SCENARIOS.filter((v) => s.scenarios.includes(v)),
    fromYear: s.fromYear,
    toYear: s.toYear,
    label: label === "" ? null : label,
  }
}

/** Message key for a failed simulation request. */
export function simulationErrorKey(error: unknown): string {
  const status = errorStatus(error)
  if (status === undefined) return "clients.errors.network"
  if (status === 412) return "simulation.errors.stale"
  if (status === 422) return "simulation.errors.incomplete"
  if (status === 404) return "simulation.errors.unavailable"
  return "clients.errors.generic"
}
