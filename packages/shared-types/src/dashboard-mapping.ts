import { z } from "zod"

/**
 * Column mapping of a client's dashboard source (PNL-02.1). Single source of truth for the API
 * and the Python pipeline: `pipelines/painel/schemas/mapeamento.schema.json` is the JSON Schema of
 * `dashboardMappingSchema`, and a test fails when the two disagree. Keys are in pt-BR, like the
 * pipeline's client config (`cliente.schema.json`).
 */
export const MAPPING_SOURCE_TYPES = ["csv", "xlsx", "contaazul"] as const
export const FILE_SOURCE_TYPES = ["csv", "xlsx"] as const

/** Canonical columns of the `financeiro` template. */
export const CANONICAL_COLUMNS = [
  "id_lancamento",
  "dt_competencia",
  "dt_vencimento",
  "dt_pagamento",
  "vl_lancamento",
  "tp_lancamento",
  "nm_categoria",
  "nm_conta",
  "nm_contraparte",
] as const
/** Columns a csv/xlsx mapping must name. */
export const REQUIRED_COLUMNS = [
  "dt_vencimento",
  "vl_lancamento",
  "tp_lancamento",
  "nm_categoria",
] as const

export const DASHBOARD_KPIS = [
  "receita",
  "despesa",
  "resultado",
  "fluxo_caixa_realizado",
  "fluxo_caixa_previsto",
  "contas_pagar_vencidas",
  "contas_receber_vencidas",
  "top_categorias",
  "comparativo_mes_anterior",
  "comparativo_ano_anterior",
] as const

/** `br`: 1.234,56; `us`: 1,234.56. */
export const NUMBER_FORMATS = ["br", "us"] as const
export const DATE_FORMATS = ["dd/mm/aaaa", "aaaa-mm-dd", "mm/dd/aaaa"] as const
export const ACCOUNTING_REGIMES = ["caixa", "competencia"] as const

const text = z.string().min(1).max(200)

/** Canonical column -> column name in the client's file. */
export const columnMapSchema = z.strictObject({
  id_lancamento: text.optional(),
  dt_competencia: text.optional(),
  dt_vencimento: text,
  dt_pagamento: text.optional(),
  vl_lancamento: text,
  tp_lancamento: text,
  nm_categoria: text,
  nm_conta: text.optional(),
  nm_contraparte: text.optional(),
})

const common = {
  formato_numero: z.enum(NUMBER_FORMATS).default("br"),
  formato_data: z.enum(DATE_FORMATS).default("dd/mm/aaaa"),
  regime: z.enum(ACCOUNTING_REGIMES).default("caixa"),
  kpis_ativos: z
    .array(z.enum(DASHBOARD_KPIS))
    .min(1)
    .refine((k) => new Set(k).size === k.length, { message: "Repeated KPI." }),
}

export const dashboardMappingSchema = z.discriminatedUnion("tipo", [
  z.strictObject({
    tipo: z.enum(FILE_SOURCE_TYPES),
    mapeamento_colunas: columnMapSchema,
    separador: z.string().length(1).optional(),
    aba: text.optional(),
    encoding: text.optional(),
    ...common,
  }),
  z.strictObject({ tipo: z.literal("contaazul"), ...common }),
])

export type DashboardMappingInput = z.input<typeof dashboardMappingSchema>
export type DashboardMapping = z.output<typeof dashboardMappingSchema>

/** The JSON Schema committed at `pipelines/painel/schemas/mapeamento.schema.json`. */
export function dashboardMappingJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(dashboardMappingSchema, { io: "input", target: "draft-2020-12" })
}
