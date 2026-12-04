import { z } from "zod"
import { errorStatus, type Translate } from "./auth"

// Fiscal profile wizard (FE-02.3, RF-03): API shapes (apps/api/src/routes/fiscal-profile.ts),
// the steps each regime shows, where a half-filled profile resumes, and decimal text helpers.
// Amounts stay strings end to end: no JS number arithmetic on money or rates.

export const FISCAL_REGIMES = ["simples_nacional", "mei", "lucro_presumido", "lucro_real"] as const
export type FiscalRegime = (typeof FISCAL_REGIMES)[number]
export const SIMPLES_ANNEXES = ["I", "II", "III", "IV", "V"] as const
export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const // prettier-ignore

type Text = string | null

/** GET /v1/clients/:id/fiscal-profile (version 0: a draft from the registry). */
export interface FiscalProfile {
  clientId: string
  version: number
  regime: FiscalRegime | null
  regimeHint: Text
  regimeConfirmed: boolean
  simplesAnnex: Text
  rbt12: Text
  mainCnae: Text
  secondaryCnaes: string[]
  uf: Text
  municipalityCode: Text
  revenue12m: Text
  payroll12m: Text
  salesMix: Record<string, unknown>[]
  creditablePurchases: Record<string, unknown>[]
  proLabore12m: Text
  individualContributors12m: Text
  ratPercent: Text
  fap: Text
  fpasCode: Text
  cprbOption: boolean | null
  presumptionActivity: Text
  accountingProfit12m: Text
  irpjAdditions12m: Text
  irpjExclusions12m: Text
  irpjPriorLosses: Text
  csllAdditions12m: Text
  csllExclusions12m: Text
  csllPriorLosses: Text
  stProducts: Record<string, unknown>[]
  stateBenefits: Record<string, unknown>[]
  updatedAt: Text
}

/** PUT body: the whole profile (the API replaces the BE-02.3 fields; read-only ones dropped). */
const READ_ONLY = new Set(["clientId", "version", "regimeHint", "regimeConfirmation", "updatedAt"])
export function profileBody(p: FiscalProfile): Record<string, unknown> {
  return Object.fromEntries(Object.entries(p).filter(([k]) => !READ_ONLY.has(k)))
}

export type StepId = "regime" | "activity" | "revenue" | "payroll"

/** Steps shown for a regime; until a regime is chosen only the first one is reachable. */
export function stepsFor(regime: FiscalRegime | null): StepId[] {
  if (regime === null) return ["regime"]
  return ["regime", "activity", "revenue", "payroll"]
}

const empty = (v: Text) => v === null || v === ""
const simples = (r: FiscalRegime | null) => r === "simples_nacional" || r === "mei"

/** Whether a step still lacks a field it asks for. */
export function stepMissing(step: StepId, p: FiscalProfile): boolean {
  switch (step) {
    case "regime":
      return p.regime === null || !p.regimeConfirmed
    case "activity":
      return empty(p.mainCnae) || empty(p.uf) || empty(p.municipalityCode)
    case "revenue":
      return (
        empty(p.revenue12m) || (simples(p.regime) && (empty(p.rbt12) || empty(p.simplesAnnex)))
      )
    case "payroll":
      return empty(p.payroll12m)
  }
}

/** Where a returning user continues: the first step with a missing field, else the last. */
export function resumeStep(p: FiscalProfile): StepId {
  const steps = stepsFor(p.regime)
  return steps.find((s) => stepMissing(s, p)) ?? steps[steps.length - 1] ?? "regime"
}

/** "1.234,56" or "1234.56" -> "1234.56"; null when blank; the input unchanged when malformed. */
export function parseDecimal(input: string): string | null {
  const v = input.trim().replace(/\s/g, "")
  if (v === "") return null
  const sign = v.startsWith("-") ? "-" : ""
  const body = sign ? v.slice(1) : v
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(body)) return sign + body.replace(/\./g, "").replace(",", ".")
  if (/^\d+(,\d+)?$/.test(body)) return sign + body.replace(",", ".")
  if (/^\d+\.\d+$/.test(body)) return sign + body
  return input
}

/** "1234.50" -> "1.234,50" (text only). */
export function formatDecimal(value: Text): string {
  if (value === null) return ""
  const [int = "", frac] = value.replace(/^-/, "").split(".")
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return (value.startsWith("-") ? "-" : "") + grouped + (frac === undefined ? "" : `,${frac}`)
}

const decimal = (t: Translate, places: number) =>
  z
    .string()
    .refine(
      (v) => {
        const d = parseDecimal(v)
        return d === null || new RegExp(`^\\d{1,13}(\\.\\d{1,${String(places)}})?$`).test(d)
      },
      t("fiscal.validation.decimal", { places }),
    )

const percent = (t: Translate) =>
  decimal(t, 4).refine((v) => {
    const d = parseDecimal(v)
    if (d === null) return true
    const [int = ""] = d.split(".")
    return int.length < 3 || /^100(\.0+)?$/.test(d)
  }, t("fiscal.validation.percent"))

const code = (t: Translate, re: RegExp, key: string) =>
  z.string().refine((v) => v.trim() === "" || re.test(v.replace(/[\s./-]/g, "")), t(key))

/** Form schema of the step fields (all strings); blank means "not filled yet". */
export const fiscalStepSchema = (t: Translate) =>
  z
    .object({
      regime: z.string(),
      regimeConfirmed: z.boolean(),
      mainCnae: code(t, /^\d{7}$/, "fiscal.validation.cnae"),
      secondaryCnaes: z
        .string()
        .refine(
          (v) => splitCodes(v).every((c) => /^\d{7}$/.test(c)),
          t("fiscal.validation.cnaeList"),
        ),
      uf: z.string(),
      municipalityCode: code(t, /^\d{7}$/, "fiscal.validation.municipality"),
      revenue12m: decimal(t, 2),
      rbt12: decimal(t, 2),
      simplesAnnex: z.string(),
      payroll12m: decimal(t, 2),
      proLabore12m: decimal(t, 2),
      individualContributors12m: decimal(t, 2),
      ratPercent: percent(t),
      fap: z.string().refine((v) => {
        const d = parseDecimal(v)
        // 0.5 to 2 (API rule), checked on the text.
        return d === null || /^(0\.[5-9]\d{0,3}|1(\.\d{1,4})?|2(\.0{1,4})?)$/.test(d)
      }, t("fiscal.validation.fap")),
      fpasCode: code(t, /^\d{3}$/, "fiscal.validation.fpas"),
    })
    .refine((s) => !s.regimeConfirmed || s.regime !== "", {
      message: t("fiscal.validation.regimeRequired"),
      path: ["regime"],
    })

export type FiscalStepState = z.input<ReturnType<typeof fiscalStepSchema>>

/** CNAE list typed with commas, semicolons or line breaks. */
export function splitCodes(v: string): string[] {
  return v
    .split(/[,;\n]/)
    .map((c) => c.replace(/[\s./-]/g, ""))
    .filter((c) => c !== "")
}

/** Message key for a failed load or save of the profile. */
export function fiscalErrorKey(error: unknown): string {
  const status = errorStatus(error)
  if (status === undefined) return "clients.errors.network"
  if (status === 412) return "fiscal.errors.stale"
  if (status === 404) return "clients.errors.notFound"
  if (status === 400) return "fiscal.errors.invalid"
  return "clients.errors.generic"
}
