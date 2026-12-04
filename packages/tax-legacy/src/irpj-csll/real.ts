import type Decimal from "decimal.js"
import { Fiscal, dec, percentOf, toAmount } from "../decimal.js"
import {
  type IsoDate,
  type LegalSource,
  type ResolvedRule,
  defineRuleTable,
  resolveRule,
} from "../rule-table.js"

/**
 * IRPJ and CSLL under Lucro Real, from an informed accounting profit with additions and exclusions
 * (ADR 012). No LALUR bookkeeping: the caller informs the adjustments and the loss balances.
 */

const RIR_URL = "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/decreto/d9580.htm"
const LEI_9249_URL = "https://www.planalto.gov.br/ccivil_03/leis/l9249.htm"
const LEI_7689_URL = "https://www.planalto.gov.br/ccivil_03/leis/l7689.htm"
const LEI_9065_URL = "https://www.planalto.gov.br/ccivil_03/leis/l9065.htm"

export interface IrpjRates {
  /** Normal rate, percent. */
  rate: string
  /** Surcharge rate, percent, on the part of the base above the threshold. */
  surchargeRate: string
  /** Surcharge threshold per month of the period, R$. */
  monthlyThreshold: string
}

/** IRPJ 15% plus 10% on the base above R$ 20,000 per month (R$ 60,000/quarter, R$ 240,000/year). */
export const IRPJ_LUCRO_REAL_RATES = defineRuleTable<IrpjRates>("irpj.lucro-real.rates", [
  {
    validFrom: "1996-01-01",
    source: {
      norm: "Lei 9.249/1995",
      provision:
        "art. 3º, caput e § 1º (redação da Lei 9.430/1996, art. 4º); RIR/2018 (Decreto 9.580/2018), arts. 225 e 624",
      url: LEI_9249_URL,
    },
    value: { rate: "15", surchargeRate: "10", monthlyThreshold: "20000" },
  },
])

export interface CsllRates {
  /** Rate for non-financial legal entities, percent: the only one computed. */
  general: string
  /** Financial-sector rates, recorded for reference only; never computed. */
  financialInstitutions: readonly { category: string; rate: string }[]
}

export const CSLL_RATES = defineRuleTable<CsllRates>("csll.rates", [
  {
    validFrom: "2015-10-01",
    source: {
      norm: "Lei 7.689/1988",
      provision: "art. 3º, I, II e III (redação da Lei 13.169/2015)",
      url: LEI_7689_URL,
    },
    value: {
      general: "9",
      financialInstitutions: [
        { category: "bancos (art. 3º, I)", rate: "20" },
        { category: "demais instituições financeiras e equiparadas (art. 3º, II)", rate: "15" },
      ],
    },
  },
])

/** Loss offset limit: 30% of the adjusted profit (IRPJ) or adjusted base (CSLL). */
export const LOSS_OFFSET_LIMIT = defineRuleTable<string>("irpj-csll.loss-offset-limit", [
  {
    validFrom: "1995-01-01",
    source: {
      norm: "Lei 8.981/1995",
      provision:
        "arts. 42 e 58; Lei 9.065/1995, arts. 15 e 16; RIR/2018 (Decreto 9.580/2018), art. 580",
      url: LEI_9065_URL,
    },
    value: "30",
  },
])

export const LUCRO_REAL_NOTICES = [
  "Lucro Real calculado a partir do lucro contábil e dos ajustes informados; não há escrituração do LALUR/LACS.",
  "Incentivos fiscais deduzidos do IRPJ (PAT, Lei do Bem, doações) e retenções na fonte não são considerados.",
] as const

export type LucroRealPeriod = "quarterly" | "annual"
export type LucroRealTaxpayer = "general" | "financial-institution"

export interface BaseAdjustments {
  additions: Decimal
  exclusions: Decimal
  /** Loss (IRPJ) or negative base (CSLL) balance from previous periods, R$. */
  lossBalance: Decimal
}

export interface LucroRealInput {
  /** Last day of the quarter or of the year. */
  periodEnd: IsoDate
  period: LucroRealPeriod
  taxpayer: LucroRealTaxpayer
  /** Accounting profit before IRPJ and CSLL; negative for a loss. */
  accountingProfit: Decimal
  irpj: BaseAdjustments
  csll: BaseAdjustments
  /** Annual mode: monthly estimates already paid, subtracted to give the balance payable. */
  estimatesPaid?: { irpj: Decimal; csll: Decimal }
}

export interface LucroRealTax {
  /** Profit after additions and exclusions, before loss offset (may be negative). */
  adjusted: Decimal
  lossOffset: Decimal
  taxable: Decimal
  normal: Decimal
  surcharge: Decimal
  total: Decimal
  /** Total minus estimates paid (annual) or the total (quarterly); negative means a credit. */
  payable: Decimal
  lossBalanceAfter: Decimal
}

export type LucroRealResult =
  | {
      status: "computed"
      irpj: LucroRealTax
      csll: LucroRealTax
      ruleVersions: string[]
      sources: LegalSource[]
      notices: string[]
    }
  | { status: "unsupported"; reason: string }

export function calculateLucroReal(input: LucroRealInput): LucroRealResult {
  const irpjRule = resolveRule(IRPJ_LUCRO_REAL_RATES, input.periodEnd)
  const csllRule = resolveRule(CSLL_RATES, input.periodEnd)
  const limitRule = resolveRule(LOSS_OFFSET_LIMIT, input.periodEnd)
  if (input.taxpayer === "financial-institution") {
    return {
      status: "unsupported",
      reason:
        "CSLL de instituições financeiras (Lei 7.689/1988, art. 3º, I e II) ainda não é calculada.",
    }
  }
  const months = input.period === "quarterly" ? 3 : 12
  const threshold = dec(irpjRule.value.monthlyThreshold).times(months)
  const limit = dec(limitRule.value)
  const irpjBase = offsetLoss(input.accountingProfit, input.irpj, limit)
  const csllBase = offsetLoss(input.accountingProfit, input.csll, limit)
  const irpj = { ...irpjBase, ...irpjAmounts(irpjBase.taxable, irpjRule.value, threshold) }
  const csll = { ...csllBase, ...csllAmounts(csllBase.taxable, csllRule.value) }
  const paid = input.period === "annual" ? input.estimatesPaid : undefined
  const rules: ResolvedRule<unknown>[] = [irpjRule, csllRule, limitRule]
  return {
    status: "computed",
    irpj: { ...irpj, payable: irpj.total.minus(paid?.irpj ?? 0) },
    csll: { ...csll, payable: csll.total.minus(paid?.csll ?? 0) },
    ruleVersions: rules.map((r) => r.versionId),
    sources: rules.map((r) => r.source),
    notices: [...LUCRO_REAL_NOTICES],
  }
}

export interface MonthlyEstimateInput {
  month: IsoDate
  /** Estimate bases already computed (gross revenue × presumption percentage, plus other income). */
  irpjBase: Decimal
  csllBase: Decimal
}

/** Monthly estimate under annual Lucro Real (Lei 9.430/1996, art. 2º) from already-computed bases. */
export function calculateLucroRealMonthlyEstimate(input: MonthlyEstimateInput) {
  const irpjRule = resolveRule(IRPJ_LUCRO_REAL_RATES, input.month)
  const csllRule = resolveRule(CSLL_RATES, input.month)
  const irpjBase = toAmount(input.irpjBase)
  const csllBase = toAmount(input.csllBase)
  return {
    irpj: {
      base: irpjBase,
      ...irpjAmounts(irpjBase, irpjRule.value, dec(irpjRule.value.monthlyThreshold)),
    },
    csll: { base: csllBase, ...csllAmounts(csllBase, csllRule.value) },
    ruleVersions: [irpjRule.versionId, csllRule.versionId],
    sources: [irpjRule.source, csllRule.source],
  }
}

function offsetLoss(profit: Decimal, adj: BaseAdjustments, limitPercent: Decimal) {
  const zero = new Fiscal(0)
  const adjusted = toAmount(profit.plus(adj.additions).minus(adj.exclusions))
  const balance = toAmount(adj.lossBalance)
  if (adjusted.lessThanOrEqualTo(0)) {
    return {
      adjusted,
      lossOffset: zero,
      taxable: zero,
      lossBalanceAfter: balance.minus(adjusted),
    }
  }
  const lossOffset = Fiscal.min(balance, toAmount(percentOf(adjusted, limitPercent)))
  return {
    adjusted,
    lossOffset,
    taxable: adjusted.minus(lossOffset),
    lossBalanceAfter: balance.minus(lossOffset),
  }
}

function irpjAmounts(taxable: Decimal, rates: IrpjRates, threshold: Decimal) {
  const normal = toAmount(percentOf(taxable, dec(rates.rate)))
  const excess = Fiscal.max(0, taxable.minus(threshold))
  const surcharge = toAmount(percentOf(excess, dec(rates.surchargeRate)))
  return { normal, surcharge, total: normal.plus(surcharge) }
}

function csllAmounts(taxable: Decimal, rates: CsllRates) {
  const normal = toAmount(percentOf(taxable, dec(rates.general)))
  return { normal, surcharge: new Fiscal(0), total: normal }
}
