import {
  type FpasCode,
  FPAS_CODES,
  type PresumidoActivity,
  type RatRiskLevel,
  dec,
  sum,
  toAmount,
} from "@trs/tax-legacy"
import type { Regime, ReformSale, SimulationProfile } from "@trs/simulation"
import type Decimal from "decimal.js"
import type { FiscalProfile } from "../routes/fiscal-profile.js"

/*
 * Stored fiscal profile (BE-02.3) -> annual simulation profile of @trs/simulation (BE-02.4). Pure
 * mapping, no tax rule: what a figure means is decided by tax-legacy and the orchestrator. A field
 * a requested regime needs and the profile lacks is reported, never filled with a guess.
 */

export interface MappingIssue {
  field: string
  problem: "missing" | "invalid" | "unsupported"
}

interface Mapped {
  ok: true
  profile: SimulationProfile
}
interface Unmapped {
  ok: false
  issues: MappingIssue[]
}
export type MappingResult = Mapped | Unmapped

/** Profile activities that tax-legacy's Lucro Presumido percentages cover. */
const PRESUMIDO_ACTIVITY: Partial<Record<string, PresumidoActivity>> = {
  fuel_resale: "FUEL_RESALE",
  goods_and_industry: "COMMERCE_INDUSTRY",
  hospital_services: "HOSPITAL_SERVICES",
  cargo_transport: "CARGO_TRANSPORT",
  passenger_transport: "PASSENGER_TRANSPORT",
  services: "SERVICES",
}

/** RAT rate in percent (1, 2 or 3) is the risk level of Lei 8.212/1991, art. 22, II. */
const RAT_LEVELS: readonly RatRiskLevel[] = [1, 2, 3]

/** Placeholder FPAS where payroll is not read (it never reaches a computed figure). */
const DEFAULT_FPAS: FpasCode = "515"

/**
 * Builds the simulation profile for `regimes`. The ISS rate (percent) comes from the stored
 * profile (BE-02.3c); `issRateOverride` (from the request, optional) replaces it for one run. It
 * is required only when there is services revenue.
 */
export function toSimulationProfile(
  p: FiscalProfile,
  regimes: readonly Regime[],
  issRateOverride: string | null = null,
): MappingResult {
  const issRate = issRateOverride ?? p.issRate
  const issues: MappingIssue[] = []
  const need = (field: string, value: string | null): Decimal => {
    if (value === null) issues.push({ field, problem: "missing" })
    return dec(value ?? "0")
  }
  const optional = (value: string | null) => dec(value ?? "0")

  if (p.uf === null) issues.push({ field: "uf", problem: "missing" })
  const revenue = need("revenue12m", p.revenue12m)
  if (p.salesMix.length === 0) issues.push({ field: "salesMix", problem: "missing" })
  const lineAmount = (l: FiscalProfile["salesMix"][number], i: number): Decimal => {
    if (l.amount !== null) return dec(l.amount)
    if (l.sharePercent === null) {
      issues.push({ field: `salesMix[${String(i)}].amount`, problem: "missing" })
      return dec("0")
    }
    return toAmount(revenue.times(dec(l.sharePercent)).dividedBy(100))
  }
  const amounts = p.salesMix.map((l, i) => ({ type: l.operationType, amount: lineAmount(l, i) }))
  const revenueOf = (type: string) => {
    const lines = amounts.filter((a) => a.type === type)
    return sum(lines.map((a) => a.amount))
  }
  const goodsRevenue = revenueOf("goods")
  const servicesRevenue = revenueOf("services")
  if (!servicesRevenue.isZero() && issRate === null) {
    issues.push({ field: "issRate", problem: "missing" })
  }

  const simples = regimes.includes("SIMPLES")
  const presumido = regimes.includes("PRESUMIDO")
  const real = regimes.includes("REAL")

  // CBS/IBS input of the official engine, read only for Presumido and Real (regular regime).
  const sales: ReformSale[] = []
  if (presumido || real) {
    if (p.municipalityCode === null) issues.push({ field: "municipalityCode", problem: "missing" })
    p.salesMix.forEach((l, i) => {
      const at = (f: string) => `salesMix[${String(i)}].${f}`
      const code = l.operationType === "goods" ? "ncm" : "nbs"
      const value = l[code]
      if (value === null) issues.push({ field: at(code), problem: "missing" })
      if (l.cst === null) issues.push({ field: at("cst"), problem: "missing" })
      if (l.cClassTrib === null) issues.push({ field: at("cClassTrib"), problem: "missing" })
      const amount = amounts[i]?.amount ?? dec("0")
      if (value !== null && l.cst !== null && l.cClassTrib !== null) {
        const id = code === "ncm" ? { ncm: value } : { nbs: value }
        sales.push({ ...id, cst: l.cst, cClassTrib: l.cClassTrib, amount })
      }
    })
  }

  let annex: SimulationProfile["simples"]["annex"] = "I"
  let rbt12 = dec("0")
  if (simples) {
    if (p.simplesAnnex === null) {
      issues.push({ field: "simplesAnnex", problem: "missing" })
    } else {
      annex = p.simplesAnnex as SimulationProfile["simples"]["annex"]
    }
    rbt12 = need("rbt12", p.rbt12)
  }

  // Payroll is read for CPP outside the DAS: Presumido, Real and Simples annex IV.
  const payrollNeeded = presumido || real || (simples && p.simplesAnnex === "IV")
  let payroll: SimulationProfile["payroll"] = {
    employeePayroll: dec("0"),
    rat: { riskLevel: 1, fap: "1" },
    fpas: "515",
  }
  if (payrollNeeded) {
    const employeePayroll = need("payroll12m", p.payroll12m)
    const rat = p.ratPercent
    const level = RAT_LEVELS.find((l) => rat !== null && dec(rat).equals(l))
    if (level === undefined) {
      issues.push({ field: "ratPercent", problem: p.ratPercent === null ? "missing" : "invalid" })
    }
    if (p.fap === null) issues.push({ field: "fap", problem: "missing" })
    const fpas = FPAS_CODES.find((c) => c === p.fpasCode)
    if (fpas === undefined) {
      issues.push({ field: "fpasCode", problem: p.fpasCode === null ? "missing" : "unsupported" })
    }
    payroll = {
      employeePayroll,
      individualContributorPay: optional(p.individualContributors12m),
      rat: { riskLevel: level ?? 1, fap: p.fap ?? "1" },
      fpas: fpas ?? DEFAULT_FPAS,
    }
  }

  let presumidoActivity: PresumidoActivity = "SERVICES"
  if (presumido) {
    const activity = p.presumptionActivity
    const mapped = activity === null ? undefined : PRESUMIDO_ACTIVITY[activity]
    if (mapped === undefined) {
      issues.push({
        field: "presumptionActivity",
        problem: p.presumptionActivity === null ? "missing" : "unsupported",
      })
    } else {
      presumidoActivity = mapped
    }
  }

  const profit = p.accountingProfit12m
  const accountingProfit = real ? need("accountingProfit12m", profit) : optional(profit)

  if (issues.length > 0) return { ok: false, issues }
  return {
    ok: true,
    profile: {
      uf: p.uf ?? "",
      goodsRevenue,
      servicesRevenue,
      issRate: issRate ?? "0",
      creditablePurchases: sum(p.creditablePurchases.map((l) => dec(l.amount))),
      simples: {
        annex,
        rbt12,
        ...(p.payroll12m === null ? {} : { payroll12: dec(p.payroll12m) }),
      },
      presumidoActivity,
      lucroReal: {
        accountingProfit,
        irpj: {
          additions: optional(p.irpjAdditions12m),
          exclusions: optional(p.irpjExclusions12m),
          lossBalance: optional(p.irpjPriorLosses),
        },
        csll: {
          additions: optional(p.csllAdditions12m),
          exclusions: optional(p.csllExclusions12m),
          lossBalance: optional(p.csllPriorLosses),
        },
      },
      payroll,
      reform: { municipalityCode: p.municipalityCode ?? "", sales },
    },
  }
}
