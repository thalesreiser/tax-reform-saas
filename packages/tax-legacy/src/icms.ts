import type Decimal from "decimal.js"
import { Fiscal, dec, toAmount } from "./decimal.js"
import {
  type IsoDate,
  type LegalSource,
  type ResolvedRule,
  type RuleTable,
  defineRuleTable,
  resolveRule,
} from "./rule-table.js"
import { type TaxAmount, calculateTaxAmount } from "./tax-amount.js"

/**
 * ICMS on the sale of goods: internal (modal) rate of each UF and the interstate rates set by the
 * Senate. Validity starts at the earliest simulation date the product supports (2026-01-01); older
 * periods are not modelled. Out of scope here: ICMS-ST (MOT-02.11), DIFAL and FCP (MOT-02.12), state
 * benefits (MOT-02.13) and rates specific to a product (fuel, energy, telecom, essential goods).
 */

export const BRAZILIAN_UFS = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
] as const
export type Uf = (typeof BRAZILIAN_UFS)[number]

export function isUf(value: string): value is Uf {
  return (BRAZILIAN_UFS as readonly string[]).includes(value)
}

const FROM = "2026-01-01"

/** One internal-rate version: `[validFrom, validTo?, rate %, state law, provision]`. */
type InternalRow = [IsoDate, IsoDate | undefined, string, string, string]

/**
 * Internal modal rate (general rate for goods), in percent, without FCP/FECP surcharges.
 * PROVISIONAL: transcribed from each state's ICMS law; not yet checked against the consolidated
 * text published by each Sefaz (see ICMS_PROVISIONAL_NOTICE and the PR's open questions).
 */
const INTERNAL_ROWS: Record<Uf, InternalRow[]> = {
  AC: [[FROM, undefined, "19", "LC estadual 55/1997 (AC)", "art. 17, I"]],
  AL: [
    [FROM, "2026-03-31", "19", "Lei 5.900/1996 (AL)", "art. 17, I, b (redação da Lei 8.792/2022)"],
    [
      "2026-04-01",
      undefined,
      "20.5",
      "Lei 5.900/1996 (AL)",
      "art. 17, I, b (redação da Lei 9.776/2025)",
    ],
  ],
  AM: [
    [
      FROM,
      undefined,
      "20",
      "LC estadual 19/1997 (AM)",
      "art. 12, I, b (redação da Lei 6.108/2022)",
    ],
  ],
  AP: [[FROM, undefined, "18", "Lei 400/1997 (AP)", "art. 27"]],
  BA: [[FROM, undefined, "20.5", "Lei 7.014/1996 (BA)", "art. 15, I (redação da Lei 14.629/2023)"]],
  CE: [[FROM, undefined, "20", "Lei 12.670/1996 (CE)", "art. 44 (redação da Lei 18.305/2023)"]],
  DF: [[FROM, undefined, "20", "Lei 1.254/1996 (DF)", "art. 18 (redação da Lei 7.326/2023)"]],
  ES: [[FROM, undefined, "17", "Lei 7.000/2001 (ES)", "art. 20"]],
  GO: [[FROM, undefined, "19", "Lei 11.651/1991 (GO)", "art. 20 (redação da Lei 21.670/2022)"]],
  MA: [[FROM, undefined, "23", "Lei 7.799/2002 (MA)", "art. 23, I (redação da Lei 12.426/2024)"]],
  MG: [[FROM, undefined, "18", "Lei 6.763/1975 (MG)", "art. 12, I, e"]],
  MS: [[FROM, undefined, "17", "Lei 1.810/1997 (MS)", "art. 41"]],
  MT: [[FROM, undefined, "17", "Lei 7.098/1998 (MT)", "art. 14"]],
  PA: [[FROM, undefined, "19", "Lei 5.530/1989 (PA)", "art. 12 (redação da Lei 9.783/2022)"]],
  PB: [[FROM, undefined, "20", "Lei 6.379/1996 (PB)", "art. 11, I (redação da Lei 12.788/2023)"]],
  PE: [[FROM, undefined, "20.5", "Lei 15.730/2016 (PE)", "art. 15, I"]],
  PI: [[FROM, undefined, "22.5", "Lei 4.257/1989 (PI)", "art. 23, I (redação da Lei 8.558/2024)"]],
  PR: [
    [FROM, undefined, "19.5", "Lei 11.580/1996 (PR)", "art. 14, VI (redação da Lei 21.850/2023)"],
  ],
  RJ: [[FROM, undefined, "20", "Lei 2.657/1996 (RJ)", "art. 14, VI"]],
  RN: [[FROM, undefined, "20", "Lei 6.968/1996 (RN)", "art. 27, I (redação da Lei 11.999/2024)"]],
  RO: [[FROM, undefined, "19.5", "Lei 688/1996 (RO)", "art. 27, I (redação da Lei 5.629/2023)"]],
  RR: [[FROM, undefined, "20", "Lei 59/1993 (RR)", "art. 27, I (redação da Lei 1.719/2022)"]],
  RS: [[FROM, undefined, "17", "Lei 8.820/1989 (RS)", "art. 27, X"]],
  SC: [[FROM, undefined, "17", "Lei 10.297/1996 (SC)", "art. 19, I"]],
  SE: [[FROM, undefined, "19", "Lei 3.796/1996 (SE)", "art. 40, I"]],
  SP: [[FROM, undefined, "18", "Lei 6.374/1989 (SP)", "art. 34, § 1º"]],
  TO: [[FROM, undefined, "20", "Lei 1.287/2001 (TO)", "art. 27, I (redação da Lei 4.141/2023)"]],
}

export const ICMS_INTERNAL_RATE = Object.freeze(
  Object.fromEntries(
    BRAZILIAN_UFS.map((uf) => [
      uf,
      defineRuleTable<{ rate: string }>(
        `icms.internal-rate.${uf}`,
        INTERNAL_ROWS[uf].map(([validFrom, validTo, rate, norm, provision]) => ({
          validFrom,
          ...(validTo === undefined ? {} : { validTo }),
          source: { norm, provision },
          value: { rate },
        })),
      ),
    ]),
  ) as Record<Uf, RuleTable<{ rate: string }>>,
)

/** UFs of origin whose sales to the North, Northeast, Center-West and ES use 7%. */
const SOUTH_SOUTHEAST_EXCEPT_ES: readonly Uf[] = ["MG", "PR", "RJ", "RS", "SC", "SP"]

/** Interstate rates in percent (Res. SF 22/1989, art. 1º, caput and parágrafo único, II). */
export const ICMS_INTERSTATE_RATE = defineRuleTable<{ general: string; southToNorth: string }>(
  "icms.interstate-rate",
  [
    {
      validFrom: FROM,
      source: {
        norm: "Resolução do Senado Federal 22/1989",
        provision: "art. 1º, caput e parágrafo único, II",
        url: "https://legis.senado.leg.br/norma/590536",
      },
      value: { general: "12", southToNorth: "7" },
    },
  ],
)

/** Imported goods (import content above 40%) in interstate operations (Res. SF 13/2012, art. 1º). */
export const ICMS_IMPORTED_RATE = defineRuleTable<string>("icms.imported-interstate-rate", [
  {
    validFrom: FROM,
    source: {
      norm: "Resolução do Senado Federal 13/2012",
      provision: "art. 1º",
      url: "https://legis.senado.leg.br/norma/585919",
    },
    value: "4",
  },
])

/** What may change the ICMS of a UF beyond the general rate. */
export type IcmsCoverageKind = "st" | "difal" | "benefit"

/** Structured notice: the result leaves out a rule that may apply in this UF. */
export interface IcmsCoverageNotice {
  kind: IcmsCoverageKind
  uf: Uf
  message: string
}

/**
 * Extension point for state-specific rules. MOT-02.11 to MOT-02.13 register RS and SP here (and
 * MOT-02.14 the next UFs); a UF that declares a kind as covered stops getting its notice.
 */
export interface IcmsStateRules {
  covers: readonly IcmsCoverageKind[]
}

export const ICMS_STATE_RULES: Partial<Record<Uf, IcmsStateRules>> = {}

const COVERAGE_MESSAGES: Record<IcmsCoverageKind, (uf: Uf) => string> = {
  st: (uf) =>
    `ICMS-ST de ${uf} não está incluído: produtos sujeitos à substituição tributária podem ter outra carga.`,
  benefit: (uf) =>
    `Os benefícios fiscais de ICMS de ${uf} (redução de base, crédito presumido, isenção) não estão incluídos.`,
  difal: (uf) => `O DIFAL devido a ${uf} (EC 87/2015) e o FCP não estão incluídos.`,
}

export const ICMS_NOTICES = [
  "Alíquotas internas modais provisórias, pendentes de conferência com a legislação de cada Sefaz.",
  "Alíquotas específicas por produto (combustíveis, energia, comunicação, cesta básica) e adicionais de FCP/FECP não são consideradas.",
] as const

export interface IcmsRateInput {
  date: IsoDate
  /** UF of the seller. */
  origin: string
  /** UF of the buyer (equal to `origin` for an internal operation). */
  destination: string
  /** Imported good with import content above 40% (Res. SF 13/2012). */
  imported?: boolean
}

export interface IcmsRate {
  rate: Decimal
  rule: ResolvedRule<unknown>
}

/** Rate of the operation: internal modal rate, or 4%, 7% or 12% between UFs. */
export function icmsRate(input: IcmsRateInput): IcmsRate {
  const origin = checkUf(input.origin)
  const destination = checkUf(input.destination)
  if (origin === destination) {
    const rule = resolveRule(ICMS_INTERNAL_RATE[origin], input.date)
    return { rate: dec(rule.value.rate), rule }
  }
  if (input.imported === true) {
    const rule = resolveRule(ICMS_IMPORTED_RATE, input.date)
    return { rate: dec(rule.value), rule }
  }
  const rule = resolveRule(ICMS_INTERSTATE_RATE, input.date)
  const southToNorth =
    SOUTH_SOUTHEAST_EXCEPT_ES.includes(origin) && !SOUTH_SOUTHEAST_EXCEPT_ES.includes(destination)
  return { rate: dec(southToNorth ? rule.value.southToNorth : rule.value.general), rule }
}

export interface IcmsInput extends IcmsRateInput {
  /** Operation value with the ICMS inside it (LC 87/1996, art. 13, § 1º, I), R$. */
  base: Decimal
}

export interface IcmsResult extends TaxAmount {
  coverage: IcmsCoverageNotice[]
}

/** ICMS of the operation: `base × rate`, plus notices for what is not covered yet. */
export function calculateIcms(input: IcmsInput): IcmsResult {
  const { rate, rule } = icmsRate(input)
  const coverage = coverageNotices(checkUf(input.origin), checkUf(input.destination))
  const amount = calculateTaxAmount({
    tax: "ICMS",
    base: input.base,
    rate,
    rules: [rule],
    notices: [...ICMS_NOTICES, ...coverage.map((c) => c.message)],
  })
  return { ...amount, coverage }
}

/** LC 87/1996, art. 13, § 1º, I: the ICMS is part of its own base ("por dentro"). */
export const ICMS_BASE_SOURCE: LegalSource = {
  norm: "LC 87/1996",
  provision: "art. 13, § 1º, I",
  url: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm",
}

/** Base from a price without ICMS: `net ÷ (1 − rate ÷ 100)`, rounded to 2 places. */
export function icmsBaseFromNetPrice(net: Decimal, ratePercent: Decimal): Decimal {
  const rate = dec(ratePercent)
  if (rate.lessThan(0) || rate.greaterThanOrEqualTo(100)) {
    throw new RangeError(`Alíquota de ICMS inválida: ${rate.toString()}%`)
  }
  return toAmount(new Fiscal(net).dividedBy(new Fiscal(1).minus(rate.dividedBy(100))))
}

function coverageNotices(origin: Uf, destination: Uf): IcmsCoverageNotice[] {
  const wanted: [IcmsCoverageKind, Uf][] = [
    ["st", origin],
    ["benefit", origin],
  ]
  if (destination !== origin) {
    wanted.push(["st", destination], ["benefit", destination], ["difal", destination])
  }
  return wanted
    .filter(([kind, uf]) => !(ICMS_STATE_RULES[uf]?.covers.includes(kind) ?? false))
    .map(([kind, uf]) => ({ kind, uf, message: COVERAGE_MESSAGES[kind](uf) }))
}

function checkUf(value: string): Uf {
  if (!isUf(value)) throw new RangeError(`UF inválida: "${value}"`)
  return value
}
