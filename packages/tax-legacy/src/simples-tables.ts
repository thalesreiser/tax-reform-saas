import { defineRuleTable, type LegalSource, type RuleTable } from "./rule-table.js"

/**
 * Simples Nacional annexes I to V of LC 123/2006, as amended by LC 155/2016 (art. 11, III: in force
 * from 1 Jan 2018). Each annex has six brackets of annual gross revenue (RBT12) with a nominal rate
 * and a deduction (art. 18, § 1º-A) and the share of each tax in the DAS ("Percentual de
 * Repartição dos Tributos"). The same tables are reproduced in Resolução CGSN 140/2018, Anexos I-V.
 */

export const SIMPLES_ANNEXES = ["I", "II", "III", "IV", "V"] as const
export type SimplesAnnex = (typeof SIMPLES_ANNEXES)[number]

/** Taxes collected in the DAS. */
export type SimplesShareTax = "IRPJ" | "CSLL" | "COFINS" | "PIS" | "CPP" | "IPI" | "ICMS" | "ISS"

export interface SimplesBracket {
  /** Upper limit of RBT12, inclusive, R$. */
  upTo: string
  /** Nominal rate, percent. */
  nominalRate: string
  /** Amount to deduct, R$. */
  deduction: string
  /** Share of each tax in the DAS, percent; sums to 100. */
  shares: Partial<Record<SimplesShareTax, string>>
}

export interface SimplesAnnexTable {
  provision: string
  brackets: readonly SimplesBracket[]
}

type Row = [upTo: string, nominalRate: string, deduction: string, shares: readonly string[]]

function annex(
  provision: string,
  taxes: readonly SimplesShareTax[],
  rows: readonly Row[],
): SimplesAnnexTable {
  return {
    provision,
    brackets: rows.map(([upTo, nominalRate, deduction, values]) => {
      const shares: Partial<Record<SimplesShareTax, string>> = {}
      taxes.forEach((tax, i) => {
        const share = values[i]
        // A "0" share marks a tax paid outside the DAS in that bracket (6th bracket ICMS/ISS).
        if (share !== undefined && share !== "0") shares[tax] = share
      })
      return { upTo, nominalRate, deduction, shares }
    }),
  }
}

const LC_123_URL = "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm"
const SOURCE: LegalSource = {
  norm: "LC 123/2006",
  provision: "Anexos I a V (redação da LC 155/2016); Resolução CGSN 140/2018, Anexos I a V",
  url: LC_123_URL,
}

const RETAIL = ["IRPJ", "CSLL", "COFINS", "PIS", "CPP", "ICMS"] as const
const INDUSTRY = ["IRPJ", "CSLL", "COFINS", "PIS", "CPP", "IPI", "ICMS"] as const
const SERVICES = ["IRPJ", "CSLL", "COFINS", "PIS", "CPP", "ISS"] as const
const SERVICES_IV = ["IRPJ", "CSLL", "COFINS", "PIS", "ISS"] as const

// prettier-ignore
export const SIMPLES_ANNEX_TABLES: RuleTable<Record<SimplesAnnex, SimplesAnnexTable>> =
  defineRuleTable("simples.annexes", [
    {
      validFrom: "2018-01-01",
      source: SOURCE,
      value: {
        I: annex("LC 123/2006, Anexo I (comércio)", RETAIL, [
          ["180000", "4", "0", ["5.5", "3.5", "12.74", "2.76", "41.5", "34"]],
          ["360000", "7.3", "5940", ["5.5", "3.5", "12.74", "2.76", "41.5", "34"]],
          ["720000", "9.5", "13860", ["5.5", "3.5", "12.74", "2.76", "42", "33.5"]],
          ["1800000", "10.7", "22500", ["5.5", "3.5", "12.74", "2.76", "42", "33.5"]],
          ["3600000", "14.3", "87300", ["5.5", "3.5", "12.74", "2.76", "42", "33.5"]],
          ["4800000", "19", "378000", ["13.5", "10", "28.27", "6.13", "42.1", "0"]],
        ]),
        II: annex("LC 123/2006, Anexo II (indústria)", INDUSTRY, [
          ["180000", "4.5", "0", ["5.5", "3.5", "11.51", "2.49", "37.5", "7.5", "32"]],
          ["360000", "7.8", "5940", ["5.5", "3.5", "11.51", "2.49", "37.5", "7.5", "32"]],
          ["720000", "10", "13860", ["5.5", "3.5", "11.51", "2.49", "37.5", "7.5", "32"]],
          ["1800000", "11.2", "22500", ["5.5", "3.5", "11.51", "2.49", "37.5", "7.5", "32"]],
          ["3600000", "14.7", "85500", ["5.5", "3.5", "11.51", "2.49", "37.5", "7.5", "32"]],
          ["4800000", "30", "720000", ["8.5", "7.5", "20.96", "4.54", "23.5", "35", "0"]],
        ]),
        III: annex("LC 123/2006, Anexo III (serviços)", SERVICES, [
          ["180000", "6", "0", ["4", "3.5", "12.82", "2.78", "43.4", "33.5"]],
          ["360000", "11.2", "9360", ["4", "3.5", "14.05", "3.05", "43.4", "32"]],
          ["720000", "13.5", "17640", ["4", "3.5", "13.64", "2.96", "43.4", "32.5"]],
          ["1800000", "16", "35640", ["4", "3.5", "13.64", "2.96", "43.4", "32.5"]],
          ["3600000", "21", "125640", ["4", "3.5", "12.82", "2.78", "43.4", "33.5"]],
          ["4800000", "33", "648000", ["35", "15", "16.03", "3.47", "30.5", "0"]],
        ]),
        IV: annex("LC 123/2006, Anexo IV (serviços, CPP fora do DAS)", SERVICES_IV, [
          ["180000", "4.5", "0", ["18.8", "15.2", "17.67", "3.83", "44.5"]],
          ["360000", "9", "8100", ["19.8", "15.2", "20.55", "4.45", "40"]],
          ["720000", "10.2", "12420", ["20.8", "15.2", "19.73", "4.27", "40"]],
          ["1800000", "14", "39780", ["17.8", "19.2", "18.9", "4.1", "40"]],
          ["3600000", "22", "183780", ["18.8", "19.2", "18.08", "3.92", "40"]],
          ["4800000", "33", "828000", ["53.5", "21.5", "20.55", "4.45", "0"]],
        ]),
        V: annex("LC 123/2006, Anexo V (serviços)", SERVICES, [
          ["180000", "15.5", "0", ["25", "15", "14.1", "3.05", "28.85", "14"]],
          ["360000", "18", "4500", ["23", "15", "14.1", "3.05", "27.85", "17"]],
          ["720000", "19.5", "9900", ["24", "15", "14.92", "3.23", "23.85", "19"]],
          ["1800000", "20.5", "17100", ["21", "15", "15.74", "3.41", "23.85", "21"]],
          ["3600000", "23", "62100", ["23", "12.5", "14.1", "3.05", "23.85", "23.5"]],
          ["4800000", "30.5", "540000", ["35", "15.5", "16.44", "3.56", "29.5", "0"]],
        ]),
      },
    },
  ])

/**
 * Factor R (payroll of the last 12 months ÷ RBT12): activities of art. 18, § 5º-I are taxed in
 * annex III when it is at least 28%, otherwise in annex V (§ 5º-J and § 5º-M).
 */
export const SIMPLES_FACTOR_R_THRESHOLD = defineRuleTable<string>("simples.factor-r", [
  {
    validFrom: "2018-01-01",
    source: {
      norm: "LC 123/2006",
      provision: "art. 18, §§ 5º-J e 5º-M (LC 155/2016)",
      url: LC_123_URL,
    },
    value: "0.28",
  },
])

/**
 * Maximum effective ISS share of annex III, 5th bracket: above an effective rate of 14.92537% the
 * ISS is capped at 5% and the rest, `(effective rate − 5%)`, is split among the federal taxes by
 * these percentages (LC 123/2006, Anexo III, note to the repartition table).
 */
export const SIMPLES_ANNEX_III_ISS_CAP = defineRuleTable<{
  threshold: string
  issRate: string
  federalShares: Partial<Record<SimplesShareTax, string>>
}>("simples.annex-iii.iss-cap", [
  {
    validFrom: "2018-01-01",
    source: {
      norm: "LC 123/2006",
      provision: "Anexo III, 5ª faixa, nota (LC 155/2016)",
      url: LC_123_URL,
    },
    value: {
      threshold: "14.92537",
      issRate: "5",
      federalShares: { IRPJ: "6.02", CSLL: "5.26", COFINS: "19.28", PIS: "4.18", CPP: "65.26" },
    },
  },
])
