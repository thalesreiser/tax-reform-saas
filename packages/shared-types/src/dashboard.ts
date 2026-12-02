import { z } from "zod"

/**
 * Financial dashboard data of one client (PNL-03.2): the response of GET /v1/clients/:id/dashboard
 * and the input of the dashboard page. Same shape as the `financeiro.json` that painel-clientes
 * exports (`web/src/lib/dados-financeiro.ts`), so its view-model moves unchanged. Amounts are BRL
 * with 2 decimals, for display only; dates are ISO strings. Keys are in pt-BR, like the export.
 */
const mes = z.string().regex(/^\d{4}-\d{2}$/, "Use AAAA-MM.")
const dia = z.iso.date()
const valor = z.number().finite()
const texto = z.string().min(1)

const mesComTotais = z.strictObject({ mes, receita: valor, despesa: valor, resultado: valor })

const vencidos = z.strictObject({
  quantidade: z.number().int().nonnegative(),
  total: valor,
  /** Up to 10 entries, largest amount first. */
  top: z
    .array(
      z.strictObject({
        id: z.union([texto, z.number()]),
        contraparte: texto.nullable(),
        categoria: texto.nullable(),
        vencimento: dia,
        dias_atraso: z.number().int().nonnegative(),
        valor,
      }),
    )
    .max(10),
})

const categoria = z.strictObject({ categoria: texto, valor })

export const clientDashboardSchema = z.strictObject({
  meta: z.strictObject({
    /** Last closed day the numbers refer to. */
    dt_referencia: dia,
    /** When the last successful refresh finished, UTC. */
    dt_atualizacao: z.iso.datetime({ offset: true }),
    regime: z.enum(["caixa", "competencia"]),
    moeda: z.literal("BRL"),
    /** Status of the client's most recent refresh run (PNL-02.4). */
    ultima_execucao: z.enum(["queued", "running", "succeeded", "failed"]),
    /** True when `dt_atualizacao` is older than the API's staleness threshold (48 h). */
    desatualizado: z.boolean(),
  }),
  /** Monthly series up to the reference month, oldest first. */
  resultado_mensal: z.array(mesComTotais).min(1),
  /** Reference month vs previous month and same month last year (zero-filled when missing). */
  comparativo: z.strictObject({
    atual: mesComTotais,
    mes_anterior: mesComTotais,
    mesmo_mes_ano_anterior: mesComTotais,
  }),
  /** 90 realised days up to dt_referencia, then 30 forecast days (previsao); zero-filled. */
  fluxo_caixa_diario: z.array(
    z.strictObject({
      data: dia,
      previsao: z.boolean(),
      entrada_realizada: valor,
      saida_realizada: valor,
      entrada_prevista: valor,
      saida_prevista: valor,
    }),
  ),
  vencidos: z.strictObject({ receber: vencidos, pagar: vencidos }),
  /** Top 5 categories per month and type, largest first. */
  top_categorias: z.array(
    z.strictObject({
      mes,
      receita: z.array(categoria).max(5),
      despesa: z.array(categoria).max(5),
    }),
  ),
  /**
   * Opening balance (INT-01.4), only when the source sends account balances (Conta Azul):
   * `atual` = sum of the account balances on `dt_saldo`; `previsto` = `atual` plus the forecast
   * inflows minus outflows due after dt_referencia up to `dt_previsto` (dt_referencia + 30 days).
   */
  saldo: z
    .strictObject({ dt_saldo: dia, atual: valor, dt_previsto: dia, previsto: valor })
    .optional(),
})

export type ClientDashboard = z.output<typeof clientDashboardSchema>
