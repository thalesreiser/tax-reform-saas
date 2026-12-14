import { z } from "zod"
import { errorStatus, type Translate } from "./auth"
import type { PurchaseLine, StateBenefitLine, StProductLine } from "./fiscal-lists"
import type { SalesMixLine } from "./fiscal-mix"

// Fiscal profile wizard (FE-02.3, RF-03): API shapes (apps/api/src/routes/fiscal-profile.ts),
// the steps each regime shows, where a half-filled profile resumes, and decimal text helpers.
// Amounts stay strings end to end: no JS number arithmetic on money or rates.

export const FISCAL_REGIMES = ["simples_nacional", "mei", "lucro_presumido", "lucro_real"] as const
export type FiscalRegime = (typeof FISCAL_REGIMES)[number]
export const SIMPLES_ANNEXES = ["I", "II", "III", "IV", "V"] as const
/** Lucro Presumido activity groups (apps/api/src/db/schema.ts); the rates live in the API. */
export const PRESUMPTION_ACTIVITIES = [
  "fuel_resale", "goods_and_industry", "hospital_services", "cargo_transport",
  "passenger_transport", "small_services", "financial", "services",
] as const // prettier-ignore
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
  salesMix: SalesMixLine[]
  creditablePurchases: PurchaseLine[]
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
  /** Municipal ISS rate in percent, 2 to 5 (BE-02.3c). */
  issRate: Text
  stProducts: StProductLine[]
  stateBenefits: StateBenefitLine[]
  updatedAt: Text
}

/** PUT body: the whole profile (the API replaces the BE-02.3 fields; read-only ones dropped). */
const READ_ONLY = new Set(["clientId", "version", "regimeHint", "regimeConfirmation", "updatedAt"])
export function profileBody(p: FiscalProfile): Record<string, unknown> {
  return Object.fromEntries(Object.entries(p).filter(([k]) => !READ_ONLY.has(k)))
}

export type StepId =
  "regime" | "activity" | "revenue" | "profit" | "payroll" | "sales" | "purchases" | "icms"

/** Steps every regime shows; regime-specific steps are added once a regime is chosen. */
export const GENERIC_STEPS: readonly StepId[] = [
  "regime",
  "activity",
  "revenue",
  "payroll",
  "sales",
  "purchases",
  "icms",
]

/** Steps listed for a regime. Without a regime the generic steps are listed (see `stepEnabled`). */
export function stepsFor(regime: FiscalRegime | null): StepId[] {
  if (regime === null) return [...GENERIC_STEPS]
  if (regime === "lucro_real") {
    return ["regime", "activity", "revenue", "profit", "payroll", "sales", "purchases", "icms"]
  }
  return ["regime", "activity", "revenue", "payroll", "sales", "purchases", "icms"]
}

/** Until a regime is chosen only the regime step is reachable; the others show as disabled. */
export function stepEnabled(step: StepId, regime: FiscalRegime | null): boolean {
  return step === "regime" || regime !== null
}

const empty = (v: Text) => v === null || v === ""
const simples = (r: FiscalRegime | null) => r === "simples_nacional" || r === "mei"

/** Whether a step still lacks a field it asks for. */
export function stepMissing(step: StepId, p: FiscalProfile): boolean {
  switch (step) {
    case "regime":
      return p.regime === null || !p.regimeConfirmed
    case "activity":
      return (
        empty(p.mainCnae) ||
        empty(p.uf) ||
        empty(p.municipalityCode) ||
        (p.regime === "lucro_presumido" && empty(p.presumptionActivity))
      )
    case "revenue":
      return empty(p.revenue12m) || (simples(p.regime) && (empty(p.rbt12) || empty(p.simplesAnnex)))
    case "profit":
      return empty(p.accountingProfit12m)
    case "payroll":
      return empty(p.payroll12m)
    case "sales":
      return p.salesMix.length === 0
    // Optional lists: an empty list is a valid answer.
    case "purchases":
    case "icms":
      return false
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
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(body))
    return sign + body.replace(/\./g, "").replace(",", ".")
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

const decimal = (t: Translate, places: number, signed = false) =>
  z.string().refine(
    (v) => {
      const d = parseDecimal(v)
      const re = `^${signed ? "-?" : ""}\\d{1,13}(\\.\\d{1,${String(places)}})?$`
      return d === null || new RegExp(re).test(d)
    },
    t("fiscal.validation.decimal", { places }),
  )

/** Decimal text scaled to 4 places as a BigInt, so ranges compare without float math. */
export function scaled4(d: string): bigint {
  const [int = "0", frac = ""] = d.split(".")
  return BigInt(int + frac.padEnd(4, "0").slice(0, 4))
}

/** Percent (at most 100) or FAP (0,5 to 2) with up to 4 places; blank allowed. */
const ranged = (t: Translate, min: string, max: string, key: string) =>
  decimal(t, 4).refine((v) => {
    const d = parseDecimal(v)
    if (d === null || !/^\d{1,13}(\.\d{1,4})?$/.test(d)) return true
    return scaled4(d) >= scaled4(min) && scaled4(d) <= scaled4(max)
  }, t(key))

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
      presumptionActivity: z.string(),
      accountingProfit12m: decimal(t, 2, true),
      irpjAdditions12m: decimal(t, 2),
      irpjExclusions12m: decimal(t, 2),
      irpjPriorLosses: decimal(t, 2),
      csllAdditions12m: decimal(t, 2),
      csllExclusions12m: decimal(t, 2),
      csllPriorLosses: decimal(t, 2),
      proLabore12m: decimal(t, 2),
      individualContributors12m: decimal(t, 2),
      ratPercent: ranged(t, "0", "100", "fiscal.validation.percent"),
      fap: ranged(t, "0.5", "2", "fiscal.validation.fap"),
      issRate: ranged(t, "2", "5", "fiscal.validation.issRate"),
      fpasCode: code(t, /^\d{3}$/, "fiscal.validation.fpas"),
      cprbOption: z.string(),
    })
    .refine((s) => !s.regimeConfirmed || s.regime !== "", {
      message: t("fiscal.validation.regimeRequired"),
      path: ["regime"],
    })

export type FiscalStepState = z.input<ReturnType<typeof fiscalStepSchema>>

/** Amount and rate fields, typed in pt-BR in the form and sent as decimal text. */
export const DECIMAL_FIELDS = [
  "revenue12m", "rbt12", "payroll12m", "accountingProfit12m", "irpjAdditions12m",
  "irpjExclusions12m", "irpjPriorLosses", "csllAdditions12m", "csllExclusions12m",
  "csllPriorLosses", "proLabore12m", "individualContributors12m", "ratPercent", "fap",
  "issRate",
] as const satisfies readonly (keyof FiscalProfile & keyof FiscalStepState)[] // prettier-ignore

/** CPRB answer in the form: "" (not informed), "yes" or "no". */
export const cprbText = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no")
export const cprbValue = (v: string) => (v === "" ? null : v === "yes")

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
