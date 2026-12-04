import type Decimal from "decimal.js"
import { dec, percentOf, sum, toAmount, toRate } from "./decimal.js"
import {
  type IsoDate,
  type LegalSource,
  type ResolvedRule,
  defineRuleTable,
  resolveRule,
} from "./rule-table.js"

const LEI_8212_URL = "https://www.planalto.gov.br/ccivil_03/leis/l8212cons.htm"
const DEC_3048_URL = "https://www.planalto.gov.br/ccivil_03/decreto/d3048.htm"
const LEI_12546_URL = "https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2011/lei/l12546.htm"

/**
 * Tables start on 2020-01-01: earlier periods are outside the simulator's scope, and the rates
 * below were already in force then.
 */
const SCOPE_START = "2020-01-01"

/** Employer CPP rates, in percent, outside CPRB. */
export const CPP_RATES = defineRuleTable<{ employees: string; individuals: string }>("cpp.rates", [
  {
    validFrom: SCOPE_START,
    source: {
      norm: "Lei 8.212/1991",
      provision: "art. 22, I e III (redação da Lei 9.876/1999)",
      url: LEI_8212_URL,
    },
    value: { employees: "20", individuals: "20" },
  },
])

export type RatRiskLevel = 1 | 2 | 3

/** RAT/GILRAT rate by risk level and FAP limits. */
export const CPP_RAT = defineRuleTable<{
  byRisk: Record<RatRiskLevel, string>
  fapMin: string
  fapMax: string
}>("cpp.rat", [
  {
    validFrom: SCOPE_START,
    source: {
      norm: "Lei 8.212/1991",
      provision: "art. 22, II; Decreto 3.048/1999, arts. 202 e 202-A (FAP 0,5 a 2,0)",
      url: DEC_3048_URL,
    },
    value: { byRisk: { 1: "1", 2: "2", 3: "3" }, fapMin: "0.5", fapMax: "2" },
  },
])

/**
 * Third-party contributions (outras entidades e fundos) by FPAS code, total in percent.
 * 507 (indústria): salário-educação 2,5 + INCRA 0,2 + SENAI 1,0 + SESI 1,5 + SEBRAE 0,6.
 * 515 (comércio/serviços): salário-educação 2,5 + INCRA 0,2 + SENAC 1,0 + SESC 1,5 + SEBRAE 0,6.
 */
export const CPP_THIRD_PARTIES = defineRuleTable<Record<FpasCode, string>>("cpp.third-parties", [
  {
    validFrom: SCOPE_START,
    source: {
      norm: "IN RFB 971/2009",
      provision:
        "Anexo II (tabela de alíquotas por código FPAS); IN RFB 2.110/2022 a partir de 2022",
    },
    value: { "507": "5.8", "515": "5.8" },
  },
])

export const FPAS_CODES = ["507", "515"] as const
export type FpasCode = (typeof FPAS_CODES)[number]

/**
 * CPRB (desoneração da folha) by period. `payrollRate` is the art. 22, I and III rate still due
 * on payroll; `cprbFactor` multiplies the CPRB rate of the activity. `null`: CPRB not available.
 */
export const CPRB_PHASE = defineRuleTable<{ payrollRate: string; cprbFactor: string } | null>(
  "cpp.cprb-phase",
  [
    {
      validFrom: "2024-01-01",
      validTo: "2024-12-31",
      source: {
        norm: "Lei 12.546/2011",
        provision: "arts. 7º e 8º (prorrogação da Lei 14.784/2023)",
        url: LEI_12546_URL,
      },
      value: { payrollRate: "0", cprbFactor: "1" },
    },
    ...(
      [
        ["2025", "5", "0.8"],
        ["2026", "10", "0.6"],
        ["2027", "15", "0.4"],
      ] as const
    ).map(([year, payrollRate, cprbFactor]) => ({
      validFrom: `${year}-01-01`,
      validTo: `${year}-12-31`,
      source: {
        norm: "Lei 14.973/2024",
        provision: "reoneração gradual (altera a Lei 12.546/2011)",
        url: LEI_12546_URL,
      },
      value: { payrollRate, cprbFactor },
    })),
    {
      validFrom: "2028-01-01",
      source: { norm: "Lei 14.973/2024", provision: "fim da CPRB a partir de 2028" },
      value: null,
    },
  ],
)

export const CPP_NOTICES = [
  "Contribuição descontada do empregado e FGTS não são considerados.",
  "Adicional de RAT para aposentadoria especial não é considerado.",
] as const

export class FapOutOfRangeError extends RangeError {
  override name = "FapOutOfRangeError"
}

export class CprbNotAvailableError extends Error {
  override name = "CprbNotAvailableError"
}

export type CppComponentKind =
  "employer-payroll" | "individual-contributors" | "rat" | "third-parties" | "cprb"

export interface CppComponent {
  kind: CppComponentKind
  /** Published base, 2 places. */
  base: Decimal
  /** Published rate in percent, 4 places. */
  rate: Decimal
  /** Published amount, 2 places. */
  amount: Decimal
}

export interface CppResult {
  components: CppComponent[]
  total: Decimal
  ruleVersions: string[]
  sources: LegalSource[]
  notices: string[]
}

export interface CppPayrollInput {
  date: IsoDate
  /** Remuneration of employees and avulsos in the month, R$. */
  employeePayroll: Decimal
  /** Pay to individual contributors (contribuintes individuais), R$. */
  individualContributorPay?: Decimal
  rat: { riskLevel: RatRiskLevel; fap: string | Decimal }
}

export interface CppInput extends CppPayrollInput {
  fpas: FpasCode
  /** When the company is under CPRB: gross revenue base and the activity's full CPRB rate (%). */
  cprb?: { revenue: Decimal; rate: string | Decimal }
}

/** Employer CPP (Lei 8.212/1991, art. 22), RAT × FAP, third parties and, if opted, CPRB. */
export function calculateCpp(input: CppInput): CppResult {
  const rules: ResolvedRule<unknown>[] = []
  const components = payrollComponents(input, rules)
  if (input.cprb) {
    const phase = resolveRule(CPRB_PHASE, input.date)
    rules.push(phase)
    if (phase.value === null) {
      throw new CprbNotAvailableError(`CPRB não está disponível em ${input.date}.`)
    }
    const payrollRate = dec(phase.value.payrollRate)
    for (const c of components) c.rate = toRate(payrollRate)
    for (const c of components) c.amount = toAmount(percentOf(c.base, c.rate))
    components.push(
      component(
        "cprb",
        input.cprb.revenue,
        dec(input.cprb.rate).times(dec(phase.value.cprbFactor)),
      ),
    )
  }
  components.push(ratComponent(input, rules))
  const thirdParties = resolveRule(CPP_THIRD_PARTIES, input.date)
  rules.push(thirdParties)
  components.push(
    component("third-parties", input.employeePayroll, dec(thirdParties.value[input.fpas])),
  )
  return result(components, rules)
}

/**
 * CPP due outside the DAS by Simples Nacional annex IV companies (LC 123/2006, art. 18, § 5º-C):
 * art. 22 contributions, including RAT × FAP; third parties are not due (LC 123/2006, art. 13, § 3º).
 */
export function calculateSimplesAnnexIvCpp(input: CppPayrollInput): CppResult {
  const rules: ResolvedRule<unknown>[] = []
  const components = payrollComponents(input, rules)
  components.push(ratComponent(input, rules))
  return result(components, rules)
}

function payrollComponents(input: CppPayrollInput, rules: ResolvedRule<unknown>[]): CppComponent[] {
  const rates = resolveRule(CPP_RATES, input.date)
  rules.push(rates)
  return [
    component("employer-payroll", input.employeePayroll, dec(rates.value.employees)),
    component(
      "individual-contributors",
      input.individualContributorPay ?? dec("0"),
      dec(rates.value.individuals),
    ),
  ]
}

function ratComponent(input: CppPayrollInput, rules: ResolvedRule<unknown>[]): CppComponent {
  const rat = resolveRule(CPP_RAT, input.date)
  rules.push(rat)
  const fap = dec(input.rat.fap)
  if (fap.lessThan(dec(rat.value.fapMin)) || fap.greaterThan(dec(rat.value.fapMax))) {
    throw new FapOutOfRangeError(`FAP deve estar entre 0,5 e 2,0 (informado: ${fap.toString()}).`)
  }
  return component(
    "rat",
    input.employeePayroll,
    dec(rat.value.byRisk[input.rat.riskLevel]).times(fap),
  )
}

function component(kind: CppComponentKind, base: Decimal, rate: Decimal): CppComponent {
  const b = toAmount(base)
  const r = toRate(rate)
  return { kind, base: b, rate: r, amount: toAmount(percentOf(b, r)) }
}

function result(components: CppComponent[], rules: ResolvedRule<unknown>[]): CppResult {
  return {
    components,
    total: sum(components.map((c) => c.amount)),
    ruleVersions: [...new Set(rules.map((r) => r.versionId))],
    sources: rules.map((r) => r.source),
    notices: [...CPP_NOTICES],
  }
}
