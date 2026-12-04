import type Decimal from "decimal.js"
import { Fiscal, dec, percentOf, sum, toAmount } from "../decimal.js"
import {
  defineRuleTable,
  resolveRule,
  type IsoDate,
  type LegalSource,
  type ResolvedRule,
  type RuleTable,
} from "../rule-table.js"

/**
 * IRPJ and CSLL under Lucro Presumido, computed per quarter (Lei 9.430/1996, arts. 1º and 25).
 *
 * - Presumed profit: presumption percentage of each activity's gross revenue (Lei 9.249/1995,
 *   art. 15 for IRPJ, art. 20 for CSLL), plus other income and capital gains added in full
 *   (Lei 9.430/1996, art. 25, II, and art. 29, II).
 * - IRPJ 15%, plus a 10% surcharge on the part of the base above R$ 60,000 per quarter
 *   (Lei 9.249/1995, art. 3º, § 1º; Lei 9.430/1996, art. 4º). CSLL 9% (Lei 7.689/1988, art. 3º, III).
 * - From 2026, the presumption percentages are increased by 10% on the revenue above R$ 5 million
 *   a year, R$ 1,250,000 per quarter (LC 224/2025, art. 4º, § 4º, VII, and § 7º). The excess is
 *   split across activities in proportion to their revenue. IRPJ applies it from 2026-01-01 and
 *   CSLL from 2026-04-01 (nonagesimal rule, LC 224/2025, art. 14). The year-end adjustment against
 *   the annual limit is not modelled.
 *
 * PIS/Cofins of the same regime are in `pis-cofins.ts`.
 */

const PLANALTO = "https://www.planalto.gov.br/ccivil_03"

export const PRESUMIDO_ACTIVITIES = [
  "FUEL_RESALE",
  "COMMERCE_INDUSTRY",
  "HOSPITAL_SERVICES",
  "CARGO_TRANSPORT",
  "PASSENGER_TRANSPORT",
  "SERVICES",
] as const
export type PresumidoActivity = (typeof PRESUMIDO_ACTIVITIES)[number]

/** Presumption percentages, as text. */
export type PresumptionPercents = Readonly<Record<PresumidoActivity, string>>

export const IRPJ_PRESUMIDO_PERCENT: RuleTable<PresumptionPercents> = defineRuleTable(
  "irpj.presumido.percent",
  [
    {
      validFrom: "1996-01-01",
      source: {
        norm: "Lei 9.249/1995",
        provision:
          "art. 15, caput (8%), § 1º, I (1,6% fuel resale), II, a (16% passenger transport), " +
          "III, a (32% services); hospital services and cargo transport at 8% per § 1º, III, a",
        url: `${PLANALTO}/leis/l9249.htm`,
      },
      value: {
        FUEL_RESALE: "1.6",
        COMMERCE_INDUSTRY: "8",
        HOSPITAL_SERVICES: "8",
        CARGO_TRANSPORT: "8",
        PASSENGER_TRANSPORT: "16",
        SERVICES: "32",
      },
    },
  ],
)

export const CSLL_PRESUMIDO_PERCENT: RuleTable<PresumptionPercents> = defineRuleTable(
  "csll.presumido.percent",
  [
    {
      validFrom: "2003-09-01",
      source: {
        norm: "Lei 9.249/1995",
        provision:
          "art. 20 (12%; 32% for the services in art. 15, § 1º, III), wording of Lei 10.684/2003, art. 22",
        url: `${PLANALTO}/leis/l9249.htm`,
      },
      value: {
        FUEL_RESALE: "12",
        COMMERCE_INDUSTRY: "12",
        HOSPITAL_SERVICES: "12",
        CARGO_TRANSPORT: "12",
        PASSENGER_TRANSPORT: "12",
        SERVICES: "32",
      },
    },
  ],
)

/** Increase over the presumption percentages on the revenue above a quarterly threshold. */
export interface PresumptionIncrease {
  /** Increase in percent of the percentage (10 means 32% → 35.2%). */
  percent: string
  /** Quarterly revenue above which the increase applies. */
  quarterlyThreshold: string
}

const NO_INCREASE: PresumptionIncrease = { percent: "0", quarterlyThreshold: "0" }
const LC_224: PresumptionIncrease = { percent: "10", quarterlyThreshold: "1250000" }
const LC_224_SOURCE = (provision: string): LegalSource => ({
  norm: "LC 224/2025",
  provision: `art. 4º, § 4º, VII, and § 7º; ${provision}`,
  url: `${PLANALTO}/leis/lcp/lcp224.htm`,
})

export const IRPJ_PRESUMIDO_INCREASE: RuleTable<PresumptionIncrease> = defineRuleTable(
  "irpj.presumido.increase",
  [
    {
      validFrom: "1996-01-01",
      validTo: "2025-12-31",
      source: { norm: "Lei 9.249/1995", provision: "art. 15 (no increase)" },
      value: NO_INCREASE,
    },
    { validFrom: "2026-01-01", source: LC_224_SOURCE("art. 14 (IRPJ)"), value: LC_224 },
  ],
)

export const CSLL_PRESUMIDO_INCREASE: RuleTable<PresumptionIncrease> = defineRuleTable(
  "csll.presumido.increase",
  [
    {
      validFrom: "2003-09-01",
      validTo: "2026-03-31",
      source: { norm: "Lei 9.249/1995", provision: "art. 20 (no increase)" },
      value: NO_INCREASE,
    },
    {
      validFrom: "2026-04-01",
      source: LC_224_SOURCE("art. 14 (CSLL, nonagesimal)"),
      value: LC_224,
    },
  ],
)

export interface IrpjRate {
  rate: string
  surchargeRate: string
  surchargeQuarterlyThreshold: string
}

export const IRPJ_RATE: RuleTable<IrpjRate> = defineRuleTable("irpj.rate", [
  {
    validFrom: "1996-01-01",
    source: {
      norm: "Lei 9.249/1995",
      provision: "art. 3º, caput and § 1º; quarterly threshold per Lei 9.430/1996, art. 4º",
      url: `${PLANALTO}/leis/l9249.htm`,
    },
    value: { rate: "15", surchargeRate: "10", surchargeQuarterlyThreshold: "60000" },
  },
])

export const CSLL_RATE: RuleTable<string> = defineRuleTable("csll.rate", [
  {
    validFrom: "2003-09-01",
    source: {
      norm: "Lei 7.689/1988",
      provision: "art. 3º, III (9%), wording of Lei 13.169/2015",
      url: `${PLANALTO}/leis/l7689.htm`,
    },
    value: "9",
  },
])

/** User-facing notices (pt-BR). */
export const IRPJ_CSLL_PRESUMIDO_SCOPE_NOTICE =
  "Cálculo trimestral pelos percentuais gerais de presunção. Não considera deduções do imposto " +
  "(incentivos, retenções na fonte), regimes especiais nem o percentual reduzido de serviços para " +
  "receita anual até R$ 120 mil."
export const IRPJ_CSLL_PRESUMIDO_INCREASE_NOTICE =
  "Receita do trimestre acima de R$ 1.250.000,00: aplicado o acréscimo de 10% nos percentuais de " +
  "presunção sobre o excedente (LC 224/2025). O ajuste anual pelo limite de R$ 5 milhões não é " +
  "considerado."

export interface PresumidoRevenue {
  activity: PresumidoActivity
  /** Gross revenue of the quarter for the activity. */
  amount: Decimal
}

export interface PresumidoInput {
  year: number
  quarter: 1 | 2 | 3 | 4
  revenues: readonly PresumidoRevenue[]
  /** Other income and capital gains, added in full to both bases. */
  otherIncome?: Decimal
}

export interface PresumidoResult {
  /** Last day of the quarter, used to resolve the rule tables. */
  date: IsoDate
  irpj: { base: Decimal; rate: Decimal; amount: Decimal; surcharge: Decimal; total: Decimal }
  csll: { base: Decimal; rate: Decimal; amount: Decimal }
  ruleVersions: string[]
  sources: LegalSource[]
  notices: string[]
}

const QUARTER_END = ["03-31", "06-30", "09-30", "12-31"] as const

export function calculateIrpjCsllPresumido(input: PresumidoInput): PresumidoResult {
  const end = QUARTER_END[input.quarter - 1]
  if (!Number.isInteger(input.year) || end === undefined) {
    throw new RangeError("Invalid year or quarter")
  }
  const date = `${String(input.year).padStart(4, "0")}-${end}`
  const zero = new Fiscal(0)
  const other = input.otherIncome ?? zero
  if (other.isNegative() || input.revenues.some((r) => r.amount.isNegative())) {
    throw new RangeError("Amounts must not be negative")
  }

  const totalRevenue = sum(input.revenues.map((r) => r.amount))
  const rules: ResolvedRule<unknown>[] = []
  let increased = false

  const presumedBase = (
    percentTable: RuleTable<PresumptionPercents>,
    increaseTable: RuleTable<PresumptionIncrease>,
  ): Decimal => {
    const percents = resolveRule(percentTable, date)
    const increase = resolveRule(increaseTable, date)
    rules.push(percents, increase)
    const threshold = dec(increase.value.quarterlyThreshold)
    const excess = totalRevenue.greaterThan(threshold) ? totalRevenue.minus(threshold) : zero
    const factor = dec(increase.value.percent)
    if (!factor.isZero() && !excess.isZero()) increased = true
    const parts = input.revenues.map((r) => {
      const percent = dec(percents.value[r.activity])
      const raised = percent.plus(percentOf(percent, factor))
      const excessPart = excess.isZero() ? zero : r.amount.times(excess).dividedBy(totalRevenue)
      return percentOf(r.amount.minus(excessPart), percent).plus(percentOf(excessPart, raised))
    })
    return toAmount(sum(parts).plus(other))
  }

  const irpjRule = resolveRule(IRPJ_RATE, date)
  const csllRule = resolveRule(CSLL_RATE, date)
  const irpjBase = presumedBase(IRPJ_PRESUMIDO_PERCENT, IRPJ_PRESUMIDO_INCREASE)
  const csllBase = presumedBase(CSLL_PRESUMIDO_PERCENT, CSLL_PRESUMIDO_INCREASE)
  rules.push(irpjRule, csllRule)

  const irpjRate = dec(irpjRule.value.rate)
  const irpjAmount = toAmount(percentOf(irpjBase, irpjRate))
  const surchargeBase = irpjBase.minus(dec(irpjRule.value.surchargeQuarterlyThreshold))
  const surcharge = surchargeBase.isPositive()
    ? toAmount(percentOf(surchargeBase, dec(irpjRule.value.surchargeRate)))
    : zero
  const csllRate = dec(csllRule.value)

  const notices = [IRPJ_CSLL_PRESUMIDO_SCOPE_NOTICE]
  if (increased) notices.push(IRPJ_CSLL_PRESUMIDO_INCREASE_NOTICE)

  return {
    date,
    irpj: {
      base: irpjBase,
      rate: irpjRate,
      amount: irpjAmount,
      surcharge,
      total: irpjAmount.plus(surcharge),
    },
    csll: { base: csllBase, rate: csllRate, amount: toAmount(percentOf(csllBase, csllRate)) },
    ruleVersions: [...new Set(rules.map((r) => r.versionId))],
    sources: rules.map((r) => r.source),
    notices,
  }
}
