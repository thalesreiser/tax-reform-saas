import type { RegimeGeralInput } from "@trs/engine-client"
import { z } from "zod"
import { CODE_FORMATS, UFS, UF_IBGE, type Uf } from "../clients/fiscal-profile.js"

/*
 * Public payload of POST /v1/calculations (BE-03.3, proposal pending Thales's decision). It only
 * maps fields to the official engine input: no rate, base or rule is computed here.
 */

/** The engine takes at most this many items per document (NF-e limit). */
export const MAX_ITEMS = 990

const code = (format: RegExp, label: string) =>
  z.string().regex(format, `${label}: digits only, invalid format`)
/** Amounts and rates are decimal text, never JSON numbers (RNF: decimal money). */
const decimal = z
  .string()
  .regex(/^\d{1,13}(\.\d{1,10})?$/, "Decimal as text, e.g. 100.50")
  .describe("Decimal as text")

const nominalRatesSchema = z
  .strictObject({
    cbs: decimal.optional(),
    ibsState: decimal.optional(),
    ibsMunicipal: decimal.optional(),
  })
  .describe("Nominal rates (%), required by the engine for operations from 2027-01-01")

export const invoiceItemSchema = z
  .strictObject({
    ncm: code(CODE_FORMATS.ncm, "NCM").optional(),
    nbs: code(CODE_FORMATS.nbs, "NBS").optional(),
    cst: code(CODE_FORMATS.cst, "CST"),
    cClassTrib: code(CODE_FORMATS.cClassTrib, "cClassTrib"),
    taxBase: decimal.describe("CBS/IBS tax base of the item"),
    quantity: decimal.optional(),
    unit: z.string().trim().min(1).max(6).optional(),
    nominalRates: nominalRatesSchema.optional(),
  })
  .refine((i) => (i.ncm === undefined) !== (i.nbs === undefined), {
    message: "Send ncm (goods) or nbs (services), not both",
  })

export const invoiceSchema = z
  .strictObject({
    issuedAt: z.iso
      .datetime({ offset: true })
      .describe("Taxable event date and time with offset, e.g. 2027-01-15T10:00:00-03:00"),
    uf: z.enum(UFS).optional().describe("Default: the client's fiscal profile"),
    municipalityCode: code(CODE_FORMATS.municipality, "Municipality")
      .optional()
      .describe("IBGE code; default: the client's fiscal profile"),
    documentModel: z
      .number()
      .int()
      .min(1)
      .max(99)
      .optional()
      .describe("e.g. 55 = NF-e, 65 = NFC-e"),
    items: z.array(invoiceItemSchema).min(1).max(MAX_ITEMS),
  })
  .meta({
    description: "One invoice: the issue date and its items. Fictional example data.",
    examples: [
      {
        issuedAt: "2027-01-15T10:00:00-03:00",
        uf: "SP",
        municipalityCode: "3550308",
        documentModel: 55,
        items: [
          {
            ncm: "84713012",
            cst: "000",
            cClassTrib: "000001",
            taxBase: "1000.00",
            quantity: "1",
            unit: "UN",
            nominalRates: { cbs: "0.9", ibsState: "0.1", ibsMunicipal: "0" },
          },
        ],
      },
    ],
  })

export type Invoice = z.output<typeof invoiceSchema>
export interface Location {
  uf: Uf
  municipalityCode: string
}

export function locationMatches(location: Location): boolean {
  return location.municipalityCode.startsWith(UF_IBGE[location.uf])
}

/** Engine input of the invoice. Decimals go as the text received, so nothing is rounded here. */
export function toEngineInput(id: string, invoice: Invoice, location: Location): RegimeGeralInput {
  return {
    id,
    // Format version of the operation document, as in the engine's official examples.
    versao: "0.0.1",
    dhFatoGerador: invoice.issuedAt,
    municipio: Number(location.municipalityCode),
    uf: location.uf,
    ...(invoice.documentModel === undefined ? {} : { tpDoc: invoice.documentModel }),
    itens: invoice.items.map((item, index) => ({
      numero: index + 1,
      ...(item.ncm === undefined ? {} : { ncm: item.ncm }),
      ...(item.nbs === undefined ? {} : { nbs: item.nbs }),
      cst: item.cst,
      cClassTrib: item.cClassTrib,
      baseCalculo: item.taxBase,
      ...(item.quantity === undefined ? {} : { quantidade: item.quantity }),
      ...(item.unit === undefined ? {} : { unidade: item.unit }),
      ...(item.nominalRates === undefined
        ? {}
        : {
            aliquotasNominais: {
              ...(item.nominalRates.cbs === undefined ? {} : { cbs: item.nominalRates.cbs }),
              ...(item.nominalRates.ibsState === undefined
                ? {}
                : { ibsEstadual: item.nominalRates.ibsState }),
              ...(item.nominalRates.ibsMunicipal === undefined
                ? {}
                : { ibsMunicipal: item.nominalRates.ibsMunicipal }),
            },
          }),
    })),
  }
}
