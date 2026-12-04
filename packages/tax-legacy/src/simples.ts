import type Decimal from "decimal.js"
import { Fiscal, dec, percentOf, sum, toAmount, toRate } from "./decimal.js"
import { type IsoDate, type LegalSource, type ResolvedRule, resolveRule } from "./rule-table.js"
import {
  SIMPLES_ANNEX_III_ISS_CAP,
  SIMPLES_ANNEX_TABLES,
  SIMPLES_FACTOR_R_THRESHOLD,
  type SimplesAnnex,
  type SimplesShareTax,
} from "./simples-tables.js"

export * from "./simples-tables.js"

export const SIMPLES_NOTICES = {
  cppOutsideDas:
    "Anexo IV: a CPP não é recolhida no DAS e é calculada à parte sobre a folha (LC 123/2006, art. 18, § 5º-C).",
  outsideDas:
    "Receita bruta acima de R$ 3,6 milhões: ICMS e ISS são recolhidos fora do DAS e não estão incluídos.",
  scope:
    "Não considera início de atividade nem receitas segregadas (ST, monofásicos, exportação, retenção de ISS).",
} as const

export class SimplesInputError extends RangeError {
  override name = "SimplesInputError"
}

/** A rule we have not encoded yet; never answered with a guess. */
export class SimplesUnsupportedError extends Error {
  override name = "SimplesUnsupportedError"
}

export interface SimplesInput {
  /** Date of the revenue (period of assessment). */
  date: IsoDate
  /** Annex of the activity, or `FACTOR_R` for activities of art. 18, § 5º-I (annex III or V). */
  annex: SimplesAnnex | "FACTOR_R"
  /** Gross revenue of the 12 months before the period (RBT12), R$. */
  rbt12: Decimal
  /** Gross revenue of the period, R$. */
  revenue: Decimal
  /** Payroll of the 12 months before the period, R$; required for `FACTOR_R`. */
  payroll12?: Decimal
}

export interface SimplesShare {
  tax: SimplesShareTax
  /** Published amount, 2 places. */
  amount: Decimal
}

export interface SimplesResult {
  tax: "SIMPLES"
  /** Annex applied (after factor R). */
  annex: SimplesAnnex
  /** Payroll ÷ RBT12, 4 places, when factor R applies. */
  factorR?: Decimal
  /** Bracket number, 1-6. */
  bracket: number
  base: Decimal
  /** Published effective rate in percent, 4 places: `(RBT12 × nominal − deduction) ÷ RBT12`. */
  effectiveRate: Decimal
  /** One entry per tax in the DAS; IRPJ, CSLL and CPP are kept for the regime comparison. */
  shares: SimplesShare[]
  /** DAS total: the sum of the published shares. */
  amount: Decimal
  /** Annex IV: CPP is due on payroll, outside the DAS. */
  cppOutsideDas: boolean
  ruleVersions: string[]
  sources: LegalSource[]
  notices: string[]
}

const RBT12_LIMIT = "4800000" // LC 123/2006, art. 3º, II (LC 155/2016)
const SUBLIMIT = "3600000" // LC 123/2006, art. 13-A (LC 155/2016)

/**
 * Simples Nacional DAS for one period (LC 123/2006, art. 18, §§ 1º, 1º-A and 4º-A). The effective
 * rate is published at 4 places and multiplies the base of each tax share.
 */
export function calculateSimples(input: SimplesInput): SimplesResult {
  const rbt12 = dec(input.rbt12)
  if (rbt12.lessThanOrEqualTo(0)) {
    throw new SimplesInputError(
      "Informe a receita bruta dos últimos 12 meses (RBT12) maior que zero.",
    )
  }
  if (rbt12.greaterThan(RBT12_LIMIT)) {
    throw new SimplesInputError("Receita bruta acima de R$ 4,8 milhões: fora do Simples Nacional.")
  }

  const rules: ResolvedRule<unknown>[] = []
  const tables = resolveRule(SIMPLES_ANNEX_TABLES, input.date)
  rules.push(tables)

  let annex: SimplesAnnex
  let factorR: Decimal | undefined
  if (input.annex === "FACTOR_R") {
    if (input.payroll12 === undefined) {
      throw new SimplesInputError("Informe a folha dos últimos 12 meses para calcular o fator R.")
    }
    const threshold = resolveRule(SIMPLES_FACTOR_R_THRESHOLD, input.date)
    rules.push(threshold)
    const ratio = dec(input.payroll12).dividedBy(rbt12)
    factorR = new Fiscal(ratio).toDecimalPlaces(4)
    annex = ratio.greaterThanOrEqualTo(threshold.value) ? "III" : "V"
  } else {
    annex = input.annex
  }

  const brackets = tables.value[annex].brackets
  const index = brackets.findIndex((b) => rbt12.lessThanOrEqualTo(b.upTo))
  const bracket = brackets[index]
  if (!bracket) throw new SimplesInputError("RBT12 fora das faixas do anexo.")

  const effectiveRate = toRate(
    percentOf(rbt12, dec(bracket.nominalRate)).minus(bracket.deduction).dividedBy(rbt12).times(100),
  )
  const base = toAmount(input.revenue)
  const share = (rate: Decimal, sharePercent: string): Decimal =>
    toAmount(percentOf(percentOf(base, rate), dec(sharePercent)))

  let shares: SimplesShare[]
  const issShare = bracket.shares.ISS
  const issRate = issShare === undefined ? undefined : percentOf(effectiveRate, dec(issShare))
  const cap = resolveRule(SIMPLES_ANNEX_III_ISS_CAP, input.date)
  if (issRate?.greaterThan(cap.value.issRate)) {
    if (annex !== "III") {
      throw new SimplesUnsupportedError(
        `Anexo ${annex}: ISS acima de 5% da receita; a redistribuição ainda não está implementada.`,
      )
    }
    rules.push(cap)
    const federalRate = effectiveRate.minus(cap.value.issRate)
    shares = Object.entries(cap.value.federalShares).map(([tax, p]) => ({
      tax: tax as SimplesShareTax,
      amount: share(federalRate, p),
    }))
    shares.push({ tax: "ISS", amount: toAmount(percentOf(base, dec(cap.value.issRate))) })
  } else {
    shares = Object.entries(bracket.shares).map(([tax, p]) => ({
      tax: tax as SimplesShareTax,
      amount: share(effectiveRate, p),
    }))
  }

  const cppOutsideDas = annex === "IV"
  const notices: string[] = [SIMPLES_NOTICES.scope]
  if (cppOutsideDas) notices.push(SIMPLES_NOTICES.cppOutsideDas)
  if (rbt12.greaterThan(SUBLIMIT)) notices.push(SIMPLES_NOTICES.outsideDas)

  return {
    tax: "SIMPLES",
    annex,
    ...(factorR === undefined ? {} : { factorR }),
    bracket: index + 1,
    base,
    effectiveRate,
    shares,
    amount: sum(shares.map((s) => s.amount)),
    cppOutsideDas,
    ruleVersions: [...new Set(rules.map((r) => r.versionId))],
    sources: rules.map((r) => r.source),
    notices,
  }
}
