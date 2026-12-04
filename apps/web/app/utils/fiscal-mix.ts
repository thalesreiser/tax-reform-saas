import { z } from "zod"
import type { Translate } from "./auth"
import { formatDecimal, parseDecimal, scaled4 } from "./fiscal-profile"

// Sales mix of the fiscal profile wizard (FE-02.3, RF-03): form rows as strings, the checks the
// API runs (apps/api/src/clients/fiscal-profile.ts) and the conversion to and from its lines.

export const OPERATION_TYPES = ["goods", "services"] as const
export const DESTINATIONS = ["intrastate", "interstate"] as const
export type MixBasis = "share" | "amount"

/** Line of the sales mix as the API sends and takes it. */
export interface SalesMixLine {
  operationType: (typeof OPERATION_TYPES)[number]
  ncm: string | null
  nbs: string | null
  description: string | null
  sharePercent: string | null
  amount: string | null
  cst: string | null
  cClassTrib: string | null
  destination: (typeof DESTINATIONS)[number]
}

/** One row of the form: the NCM or NBS goes in `code`, the share or amount in `value`. */
export interface MixRow {
  operationType: (typeof OPERATION_TYPES)[number]
  code: string
  description: string
  value: string
  cst: string
  cClassTrib: string
  destination: (typeof DESTINATIONS)[number]
}

/** Code item of the reference search (`/v1/reference/ncm|nbs`, cClassTrib from `/cst`). */
export interface CodeItem {
  codigo: string
  descricao?: string
}

const strip = (v: string) => v.replace(/[\s./-]/g, "")
const blank = (v: string) => (v.trim() === "" ? null : v.trim())

export const emptyRow = (): MixRow => ({
  operationType: "goods",
  code: "",
  description: "",
  value: "",
  cst: "",
  cClassTrib: "",
  destination: "intrastate",
})

/** Basis of a stored mix: amounts when any line has one, shares otherwise. */
export const mixBasis = (lines: readonly SalesMixLine[]): MixBasis =>
  lines.some((l) => l.amount !== null) ? "amount" : "share"

export function toRows(lines: readonly SalesMixLine[]): MixRow[] {
  return lines.map((l) => ({
    operationType: l.operationType,
    code: (l.operationType === "goods" ? l.ncm : l.nbs) ?? "",
    description: l.description ?? "",
    value: formatDecimal(l.sharePercent ?? l.amount),
    cst: l.cst ?? "",
    cClassTrib: l.cClassTrib ?? "",
    destination: l.destination,
  }))
}

export function toLines(rows: readonly MixRow[], basis: MixBasis): SalesMixLine[] {
  return rows.map((r) => {
    const goods = r.operationType === "goods"
    const code = blank(strip(r.code))
    const value = parseDecimal(r.value)
    return {
      operationType: goods ? "goods" : "services",
      ncm: goods ? code : null,
      nbs: goods ? null : code,
      description: blank(r.description),
      sharePercent: basis === "share" ? value : null,
      amount: basis === "amount" ? value : null,
      cst: blank(strip(r.cst)),
      cClassTrib: blank(strip(r.cClassTrib)),
      destination: r.destination === "interstate" ? "interstate" : "intrastate",
    }
  })
}

/** cClassTrib items of the `/v1/reference/cst` list, each with its CST. */
export function classTribItems(
  csts: readonly { codigo?: string; classificacoesTributarias?: CodeItem[] }[],
): (CodeItem & { cst: string })[] {
  return csts.flatMap((c) =>
    (c.classificacoesTributarias ?? []).map((i) => ({ ...i, cst: c.codigo ?? "" })),
  )
}

/** Shares total 100 within 0,01 (the API tolerance), compared as scaled integers. */
export function sharesTotalOk(values: readonly string[]): boolean {
  const total = values.reduce((acc, v) => acc + scaled4(parseDecimal(v) ?? "0"), 0n)
  const diff = total - scaled4("100")
  return (diff < 0n ? -diff : diff) <= scaled4("0.01")
}

const re = (places: number) => new RegExp(`^\\d{1,13}(\\.\\d{1,${String(places)}})?$`)

/** Form schema of the sales mix step. */
export const mixSchema = (t: Translate) =>
  z
    .object({
      mixBasis: z.enum(["share", "amount"]),
      salesMix: z
        .array(
          z
            .object({
              operationType: z.enum(OPERATION_TYPES),
              code: z.string(),
              description: z.string().max(200, t("fiscal.validation.description")),
              value: z.string().min(1, t("fiscal.validation.required")),
              cst: z.string(),
              cClassTrib: z
                .string()
                .refine(
                  (v) => v === "" || /^\d{6}$/.test(strip(v)),
                  t("fiscal.validation.cClassTrib"),
                ),
              destination: z.enum(DESTINATIONS),
            })
            .refine(
              (r) =>
                r.code === "" ||
                (r.operationType === "goods" ? /^\d{8}$/ : /^\d{9}$/).test(strip(r.code)),
              { message: t("fiscal.validation.goodsOrServicesCode"), path: ["code"] },
            ),
        )
        .max(200),
    })
    .superRefine((s, ctx) => {
      const places = s.mixBasis === "share" ? 4 : 2
      s.salesMix.forEach((r, i) => {
        const d = parseDecimal(r.value)
        const ok =
          d !== null && re(places).test(d) && (places === 2 || scaled4(d) <= scaled4("100"))
        if (r.value !== "" && !ok) {
          const key = places === 4 ? "fiscal.validation.percent" : "fiscal.validation.amount"
          ctx.addIssue({ code: "custom", message: t(key), path: ["salesMix", i, "value"] })
        }
      })
      const values = s.salesMix.map((r) => r.value)
      if (s.mixBasis === "share" && values.length > 0 && !sharesTotalOk(values)) {
        const message = t("fiscal.validation.sharesTotal")
        ctx.addIssue({ code: "custom", message, path: ["mixBasis"] })
      }
    })

export type MixState = z.input<ReturnType<typeof mixSchema>>
