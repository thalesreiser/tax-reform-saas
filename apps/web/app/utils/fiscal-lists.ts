import { z } from "zod"
import type { Translate } from "./auth"
import { UFS, formatDecimal, parseDecimal, scaled4 } from "./fiscal-profile"

// Creditable purchases, ST products and state benefits of the fiscal profile wizard (FE-02.3,
// RF-03): form rows as strings, the API checks (apps/api/src/clients/fiscal-profile.ts) and the
// conversion to and from its lines. Which purchase gives credit is decided by the simulation.

/** Input grouping only (apps/api/src/db/schema.ts). */
export const PURCHASE_CATEGORIES = [
  "goods_for_resale", "inputs", "services", "energy", "rent", "freight", "fixed_assets", "other",
] as const // prettier-ignore

export interface PurchaseLine {
  category: (typeof PURCHASE_CATEGORIES)[number]
  description: string | null
  amount: string
}
export interface StProductLine {
  ncm: string
  cest: string | null
  description: string | null
  sharePercent: string
}
export interface StateBenefitLine {
  uf: (typeof UFS)[number]
  code: string | null
  description: string
  legalReference: string
}

const strip = (v: string) => v.replace(/[\s./-]/g, "")
const blank = (v: string | null) => (v === null || v.trim() === "" ? null : v.trim())

export const emptyPurchase = (): ListsState["creditablePurchases"][number] => ({
  category: "inputs",
  description: "",
  amount: "",
})
export const emptyStProduct = () => ({ ncm: "", cest: "", description: "", sharePercent: "" })
export const emptyBenefit = (): ListsState["stateBenefits"][number] => ({
  // No UF until the user picks one; the schema rejects the blank value on submit.
  uf: "" as (typeof UFS)[number],
  code: "",
  description: "",
  legalReference: "",
})

export type ListsState = z.input<ReturnType<typeof listsSchema>>

export function toListsState(p: {
  creditablePurchases: PurchaseLine[]
  stProducts: StProductLine[]
  stateBenefits: StateBenefitLine[]
}): ListsState {
  return {
    creditablePurchases: p.creditablePurchases.map((l) => ({
      category: l.category,
      description: l.description ?? "",
      amount: formatDecimal(l.amount),
    })),
    stProducts: p.stProducts.map((l) => ({
      ncm: l.ncm,
      cest: l.cest ?? "",
      description: l.description ?? "",
      sharePercent: formatDecimal(l.sharePercent),
    })),
    stateBenefits: p.stateBenefits.map((l) => ({ ...l, code: l.code ?? "" })),
  }
}

/** API lines of a validated form state. */
export function toListLines(s: ListsState) {
  return {
    creditablePurchases: s.creditablePurchases.map((r) => ({
      category: r.category,
      description: blank(r.description),
      amount: parseDecimal(r.amount) ?? "",
    })),
    stProducts: s.stProducts.map((r) => ({
      ncm: strip(r.ncm),
      cest: blank(strip(r.cest)),
      description: blank(r.description),
      sharePercent: parseDecimal(r.sharePercent) ?? "",
    })),
    stateBenefits: s.stateBenefits.map((r) => ({
      uf: r.uf,
      code: blank(r.code),
      description: r.description.trim(),
      legalReference: r.legalReference.trim(),
    })),
  }
}

/** ST shares are part of the sales: they total at most 100 % (exact decimal sum). */
export function stTotalOk(values: readonly string[]): boolean {
  const total = values.reduce((acc, v) => acc + scaled4(parseDecimal(v) ?? "0"), 0n)
  return total <= scaled4("100")
}

const decimalOk = (v: string, places: number) => {
  const d = parseDecimal(v)
  return d !== null && new RegExp(`^\\d{1,13}(\\.\\d{1,${String(places)}})?$`).test(d)
}

/** Form schema of the purchases and ICMS steps. */
export const listsSchema = (t: Translate) => {
  const required = (max: number) =>
    z
      .string()
      .trim()
      .min(1, t("fiscal.validation.required"))
      .max(max, t("fiscal.validation.tooLong", { max }))
  const optionalText = (max: number) => z.string().max(max, t("fiscal.validation.tooLong", { max }))
  const percent = z
    .string()
    .refine(
      (v) => decimalOk(v, 4) && scaled4(parseDecimal(v) ?? "0") <= scaled4("100"),
      t("fiscal.validation.percent"),
    )
  return z.object({
    creditablePurchases: z
      .array(
        z.object({
          category: z.enum(PURCHASE_CATEGORIES),
          description: optionalText(200),
          amount: z.string().refine((v) => decimalOk(v, 2), t("fiscal.validation.amount")),
        }),
      )
      .max(50),
    stProducts: z
      .array(
        z.object({
          ncm: z.string().refine((v) => /^\d{8}$/.test(strip(v)), t("fiscal.validation.ncm")),
          cest: z
            .string()
            .refine((v) => v === "" || /^\d{7}$/.test(strip(v)), t("fiscal.validation.cest")),
          description: optionalText(200),
          sharePercent: percent,
        }),
      )
      .max(500)
      .refine((l) => stTotalOk(l.map((r) => r.sharePercent)), t("fiscal.validation.stTotal")),
    stateBenefits: z
      .array(
        z.object({
          uf: z.enum(UFS, { message: t("fiscal.validation.required") }),
          code: optionalText(50),
          description: required(200),
          legalReference: required(200),
        }),
      )
      .max(50),
  })
}
