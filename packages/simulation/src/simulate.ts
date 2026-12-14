/**
 * Simulation orchestrator (MOT-03.2, RF-04 to RF-06, RF-23). For each transition year 2026-2033 and
 * each regime it combines the current taxes (packages/tax-legacy, scaled by the transition tables of
 * ADR 005) with CBS, IBS and IS from the official engines, reached only through a `ReformEngine`
 * (an adapter over packages/engine-client). No CBS/IBS/IS value is ever computed here.
 *
 * IRPJ, CSLL and CPP are computed once and repeated every year, kept apart from the consumption
 * taxes (ADR 012).
 */
import type Decimal from "decimal.js"
import type { EngineError, EngineResult } from "@trs/engine-client"
import { TRANSITION_YEARS, type TransitionYear } from "@trs/shared-types"
import {
  calculateCpp,
  calculateIcms,
  calculateIrpjCsllPresumido,
  calculateIss,
  calculateLucroReal,
  calculatePisCofins,
  calculateSimples,
  calculateSimplesAnnexIvCpp,
  calculateTaxAmount,
  dec,
  sum,
  toAmount,
  transitionRules,
  type BaseAdjustments,
  type CppPayrollInput,
  type FpasCode,
  type IsoDate,
  type LegalSource,
  type ResolvedRule,
  type PresumidoActivity,
  type SimplesAnnex,
  type TaxAmount,
  type TransitionRules,
} from "@trs/tax-legacy"

export type Regime = "SIMPLES" | "PRESUMIDO" | "REAL"
export const REGIMES: readonly Regime[] = ["SIMPLES", "PRESUMIDO", "REAL"]

/** Annual figures of the client (12 months), all decimals. Sales are internal to `uf`. */
export interface SimulationProfile {
  uf: string
  goodsRevenue: Decimal
  servicesRevenue: Decimal
  /** Municipal ISS rate in percent, as text. */
  issRate: string
  /** Purchases that give PIS/Cofins credit in the non-cumulative regime (Lucro Real). */
  creditablePurchases: Decimal
  simples: { annex: SimplesAnnex | "FACTOR_R"; rbt12: Decimal; payroll12?: Decimal }
  presumidoActivity: PresumidoActivity
  lucroReal: { accountingProfit: Decimal; irpj: BaseAdjustments; csll: BaseAdjustments }
  /** Annual payroll; CPRB is not simulated yet (its phase-out changes by year, see the PR). */
  payroll: Omit<CppPayrollInput, "date"> & { fpas: FpasCode }
  /** What the official engine needs: the IBGE municipality and the annual sales mix (RF-03). */
  reform: { municipalityCode: string; sales: ReformSale[] }
}

/** One line of the annual sales mix, classified for CBS/IBS. Goods carry `ncm`, services `nbs`. */
export interface ReformSale {
  ncm?: string
  nbs?: string
  cst: string
  cClassTrib: string
  /** Annual sales of the line (CBS/IBS base). */
  amount: Decimal
}

export type EngineRegime = "REGULAR" | "SIMPLES_NACIONAL"

export interface ReformRequest {
  year: TransitionYear
  /** Date the engine resolves its rates for. */
  date: IsoDate
  regime: EngineRegime
  profile: SimulationProfile
}

/** CBS, IBS and IS as published by the official engine, with its release tag. */
export interface ReformTaxes {
  cbs: Decimal
  ibs: Decimal
  is: Decimal
  engineTag: string
  /** Reference rates fixed by Senate resolution are provisional (ADR 005). */
  provisional: boolean
  notices: string[]
  /** Engine base, rates and calculation memory (MOT-03.2c); absent from older adapters. */
  memory?: ReformMemory
}

/** Base and rate of one tax as published by the engine; null when it publishes no single value. */
export interface EngineTaxMemory {
  base: Decimal | null
  rate: Decimal | null
}

/** One engine item (sale line), copied from the engine's answer; nothing is recomputed. */
export interface EngineItemMemory {
  /** `nObj`: number of the item in the operation document. */
  item: number | null
  /** `gIBSCBS.vBC`. */
  base: Decimal | null
  /** `pCBS`, `pIBSUF`, `pIBSMun`, in percent. */
  cbsRate: Decimal | null
  ibsStateRate: Decimal | null
  ibsMunicipalRate: Decimal | null
  /** `vBCIS`, `pIS`. */
  isBase: Decimal | null
  isRate: Decimal | null
  /** `IBSCBS.memoriaCalculo` text per tax, as the engine wrote it. */
  calculation: { cbs?: string; ibsUF?: string; ibsMun?: string } | null
  /** `IS.memoriaCalculo`. */
  isCalculation: string | null
}

export interface ReformMemory {
  cbs: EngineTaxMemory
  ibs: EngineTaxMemory
  is: EngineTaxMemory
  items: EngineItemMemory[]
}

/** Port to the official engines; the adapter lives on top of packages/engine-client. */
export interface ReformEngine {
  calculate(request: ReformRequest): Promise<EngineResult<ReformTaxes>>
}

export interface TaxLine {
  tax: string
  base: Decimal | null
  rate: Decimal | null
  amount: Decimal
  source: "TAX_LEGACY" | "ENGINE"
  /** False for the 2026 CBS/IBS test amounts, offset or waived (LC 214/2025, art. 348). */
  inTotal: boolean
  /** Legal sources of the tax-legacy rule tables used (MOT-03.2c); engine lines have none. */
  sources?: LegalSource[]
}

/** Simples Nacional DAS of the year, as computed by tax-legacy (MOT-03.2c). */
export interface SimplesDasDetails {
  /** Annex applied, after factor R. */
  annex: SimplesAnnex
  factorR: Decimal | null
  /** Bracket (faixa) number, 1-6. */
  bracket: number
  rbt12: Decimal
  base: Decimal
  /** Published effective rate in percent, 4 places. */
  effectiveRate: Decimal
  amount: Decimal
  sources: LegalSource[]
}

export type YearStatus = "computed" | "pending-decision" | "engine-error"

export interface YearResult {
  year: TransitionYear
  status: YearStatus
  consumption: TaxLine[]
  income: TaxLine[]
  payroll: TaxLine[]
  /** Sum of the published amounts with `inTotal`. */
  total: Decimal
  engineTag: string | null
  engineError?: EngineError
  /** Per-item memory of the official engine, when it returned one (MOT-03.2c). */
  engineMemory?: EngineItemMemory[]
  /** Simples Nacional years computed from the DAS. */
  simplesDas?: SimplesDasDetails
  provisional: boolean
  ruleVersions: string[]
  notices: string[]
}

export interface ScenarioResult {
  regime: Regime
  years: YearResult[]
}

export interface SimulationResult {
  scenarios: ScenarioResult[]
  engineTags: string[]
  ruleVersions: string[]
  provisional: boolean
}

export const SIMPLES_TRANSITION_PENDING =
  "A composição do DAS a partir de 2027 (saída de PIS/Cofins, redução de ICMS/ISS) aguarda decisão; ano não simulado."

/** Year the unchanged income and payroll taxes are computed for (ADR 012). */
const BASE_YEAR = 2026

/** Subset to simulate; the default is every regime and every transition year. */
export interface SimulateOptions {
  regimes?: readonly Regime[]
  years?: readonly TransitionYear[]
}

export async function simulate(
  profile: SimulationProfile,
  engine: ReformEngine,
  options: SimulateOptions = {},
): Promise<SimulationResult> {
  const scenarios: ScenarioResult[] = []
  const regimes = REGIMES.filter((r) => options.regimes?.includes(r) ?? true)
  const selectedYears = TRANSITION_YEARS.filter((y) => options.years?.includes(y) ?? true)
  for (const regime of regimes) {
    const fixed = fixedTaxes(regime, profile)
    const years: YearResult[] = []
    for (const year of selectedYears)
      years.push(await simulateYear(regime, year, profile, engine, fixed))
    scenarios.push({ regime, years })
  }
  const all = scenarios.flatMap((s) => s.years)
  return {
    scenarios,
    engineTags: unique(all.flatMap((y) => (y.engineTag === null ? [] : [y.engineTag]))),
    ruleVersions: unique(all.flatMap((y) => y.ruleVersions)),
    provisional: all.some((y) => y.provisional),
  }
}

interface Fixed {
  income: TaxLine[]
  payroll: TaxLine[]
  ruleVersions: string[]
  notices: string[]
}

async function simulateYear(
  regime: Regime,
  year: TransitionYear,
  profile: SimulationProfile,
  engine: ReformEngine,
  fixed: Fixed,
): Promise<YearResult> {
  const rules = transitionRules(year)
  const base = {
    year,
    income: fixed.income,
    payroll: fixed.payroll,
    engineTag: null,
    provisional: false,
    ruleVersions: unique([...fixed.ruleVersions, ...rules.ruleVersions]),
    notices: [...fixed.notices],
  }

  if (regime === "SIMPLES") {
    if (year !== BASE_YEAR) {
      return finish({
        ...base,
        status: "pending-decision",
        consumption: [],
        notices: [...base.notices, SIMPLES_TRANSITION_PENDING],
      })
    }
    const das = simplesDas(profile, year)
    // Test rates do not apply to Simples Nacional companies (LC 214/2025, art. 348, III, c).
    return finish({
      ...base,
      status: "computed",
      consumption: das.consumption,
      simplesDas: das.details,
      ruleVersions: unique([...base.ruleVersions, ...das.ruleVersions]),
      notices: [...base.notices, ...das.notices],
    })
  }

  const current = currentConsumption(regime, profile, rules)
  const reform = await engine.calculate({ year, date: rules.date, regime: "REGULAR", profile })
  const consumption = current.lines
  const ruleVersions = unique([...base.ruleVersions, ...current.ruleVersions])
  const notices = [...base.notices, ...current.notices]
  if (!reform.ok) {
    return finish({
      ...base,
      status: "engine-error",
      engineError: reform.error,
      consumption,
      ruleVersions,
      notices,
    })
  }
  // 2026 test year: amounts offset PIS/Cofins or are waived (LC 214/2025, art. 348, I and § 1º).
  const cbs = rules.cbs.value
  const inTotal = !(
    cbs.mode === "STATUTORY" && cbs.testYear?.paymentWaivedIfObligationsMet === true
  )
  const memory = reform.value.memory
  const engineLine = (tax: string, amount: Decimal, m?: EngineTaxMemory): TaxLine => ({
    tax,
    base: m?.base ?? null,
    rate: m?.rate ?? null,
    amount,
    source: "ENGINE",
    inTotal,
  })
  return finish({
    ...base,
    status: "computed",
    consumption: [
      ...consumption,
      engineLine("CBS", reform.value.cbs, memory?.cbs),
      engineLine("IBS", reform.value.ibs, memory?.ibs),
      engineLine("IS", reform.value.is, memory?.is),
    ],
    ...(memory === undefined ? {} : { engineMemory: memory.items }),
    engineTag: reform.value.engineTag,
    provisional: reform.value.provisional,
    ruleVersions,
    notices: [...notices, ...reform.value.notices],
  })
}

function finish(year: Omit<YearResult, "total">): YearResult {
  const lines = [...year.consumption, ...year.income, ...year.payroll].filter((l) => l.inTotal)
  return { ...year, total: sum(lines.map((l) => l.amount)) }
}

const legacyLine = (t: {
  tax: string
  base: Decimal
  rate: Decimal
  amount: Decimal
  sources: readonly LegalSource[]
}): TaxLine => ({
  tax: t.tax,
  base: t.base,
  rate: t.rate,
  amount: t.amount,
  source: "TAX_LEGACY",
  inTotal: true,
  sources: [...t.sources],
})

/** PIS/Cofins, ICMS and ISS of the year, following the transition tables (ADR 005). */
function currentConsumption(
  regime: "PRESUMIDO" | "REAL",
  p: SimulationProfile,
  rules: TransitionRules,
) {
  const date = rules.date
  const lines: TaxLine[] = []
  const versions: string[] = []
  const notices: string[] = []
  const add = (t: TaxAmount) => {
    lines.push(legacyLine(t))
    versions.push(...t.ruleVersions)
    notices.push(...t.notices)
  }
  if (rules.pis.value.inForce) {
    // Presumido stays cumulative and Real is non-cumulative (development plan, MOT-02.3).
    const real = regime === "REAL"
    const pc = calculatePisCofins({
      regime: real ? "NON_CUMULATIVE" : "CUMULATIVE",
      date,
      revenue: p.goodsRevenue.plus(p.servicesRevenue),
      ...(real ? { creditablePurchases: p.creditablePurchases } : {}),
    })
    add(pc.pis)
    add(pc.cofins)
  }
  if (rules.icms.value.inForce && !p.goodsRevenue.isZero()) {
    const icms = calculateIcms({ date, origin: p.uf, destination: p.uf, base: p.goodsRevenue })
    add(scaled(icms, rules.icms.value.rateFactor, rules.icms))
  }
  if (rules.iss.value.inForce && !p.servicesRevenue.isZero()) {
    // The informed rate is checked against the LC 116/2003 limits before the factor applies.
    const iss = calculateIss({ date, base: p.servicesRevenue, rate: p.issRate })
    add(scaled(iss, rules.iss.value.rateFactor, rules.iss))
  }
  return { lines, ruleVersions: unique(versions), notices: unique(notices) }
}

/** ICMS/ISS rate × transition factor (LC 214/2025, arts. 501 and 508). */
function scaled(t: TaxAmount, factor: Decimal, rule: ResolvedRule<unknown>): TaxAmount {
  if (factor.equals(1)) return t
  const r = calculateTaxAmount({ tax: t.tax, base: t.base, rate: t.rate.times(factor), rules: [] })
  return {
    ...t,
    rate: r.rate,
    amount: r.amount,
    ruleVersions: [...t.ruleVersions, rule.versionId],
    sources: [...t.sources, rule.source],
  }
}

function simplesDas(p: SimulationProfile, year: TransitionYear) {
  const das = calculateSimples({
    date: `${String(year)}-01-01`,
    annex: p.simples.annex,
    rbt12: p.simples.rbt12,
    revenue: p.goodsRevenue.plus(p.servicesRevenue),
    ...(p.simples.payroll12 ? { payroll12: p.simples.payroll12 } : {}),
  })
  const consumption = das.shares
    .filter((s) => !["IRPJ", "CSLL", "CPP"].includes(s.tax))
    .map((s) =>
      legacyLine({
        tax: s.tax,
        base: das.base,
        rate: das.effectiveRate,
        amount: s.amount,
        sources: das.sources,
      }),
    )
  const details: SimplesDasDetails = {
    annex: das.annex,
    factorR: das.factorR ?? null,
    bracket: das.bracket,
    rbt12: p.simples.rbt12,
    base: das.base,
    effectiveRate: das.effectiveRate,
    amount: das.amount,
    sources: das.sources,
  }
  return { das, details, consumption, ruleVersions: das.ruleVersions, notices: das.notices }
}

/** IRPJ, CSLL and CPP for the base year, shown unchanged every year (ADR 012). */
function fixedTaxes(regime: Regime, p: SimulationProfile): Fixed {
  const line = (tax: string, amount: Decimal, sources: readonly LegalSource[]): TaxLine => ({
    tax,
    base: null,
    rate: null,
    amount,
    source: "TAX_LEGACY",
    inTotal: true,
    sources: [...sources],
  })
  const payrollInput = { ...p.payroll, date: `${String(BASE_YEAR)}-01-01` }

  if (regime === "SIMPLES") {
    const { das } = simplesDas(p, BASE_YEAR)
    const share = (tax: string) => das.shares.find((s) => s.tax === tax)?.amount ?? dec("0")
    const payroll = [line("CPP", share("CPP"), das.sources)]
    const versions = [...das.ruleVersions]
    const notices: string[] = []
    if (das.cppOutsideDas) {
      const cpp = calculateSimplesAnnexIvCpp(payrollInput)
      payroll.push(line("CPP", cpp.total, cpp.sources))
      versions.push(...cpp.ruleVersions)
      notices.push(...cpp.notices)
    }
    return {
      income: [
        line("IRPJ", share("IRPJ"), das.sources),
        line("CSLL", share("CSLL"), das.sources),
      ],
      payroll,
      ruleVersions: versions,
      notices,
    }
  }

  const cpp = calculateCpp(payrollInput)
  const payroll = [line("CPP", cpp.total, cpp.sources)]
  if (regime === "PRESUMIDO") {
    // Annual revenue split in four equal quarters; the last one takes the rounding remainder.
    const revenue = p.goodsRevenue.plus(p.servicesRevenue)
    const quarter = toAmount(revenue.dividedBy(4))
    const quarters = ([1, 2, 3, 4] as const).map((q) =>
      calculateIrpjCsllPresumido({
        year: BASE_YEAR,
        quarter: q,
        revenues: [
          {
            activity: p.presumidoActivity,
            amount: q === 4 ? revenue.minus(quarter.times(3)) : quarter,
          },
        ],
      }),
    )
    const sources = uniqueSources(quarters.flatMap((q) => q.sources))
    return {
      income: [
        line("IRPJ", sum(quarters.map((q) => q.irpj.total)), sources),
        line("CSLL", sum(quarters.map((q) => q.csll.amount)), sources),
      ],
      payroll,
      ruleVersions: unique([...quarters.flatMap((q) => q.ruleVersions), ...cpp.ruleVersions]),
      notices: unique([...quarters.flatMap((q) => q.notices), ...cpp.notices]),
    }
  }

  const real = calculateLucroReal({
    periodEnd: `${String(BASE_YEAR)}-12-31`,
    period: "annual",
    taxpayer: "general",
    ...p.lucroReal,
  })
  if (real.status === "unsupported") throw new RangeError(real.reason)
  return {
    income: [
      line("IRPJ", real.irpj.total, real.sources),
      line("CSLL", real.csll.total, real.sources),
    ],
    payroll,
    ruleVersions: unique([...real.ruleVersions, ...cpp.ruleVersions]),
    notices: unique([...real.notices, ...cpp.notices]),
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function uniqueSources(sources: readonly LegalSource[]): LegalSource[] {
  const seen = new Set<string>()
  return sources.filter((s) => {
    const key = JSON.stringify(s)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
