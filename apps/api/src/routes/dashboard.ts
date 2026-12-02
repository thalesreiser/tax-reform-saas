import { type ClientDashboard, clientDashboardSchema } from "@trs/shared-types"
import { type SQL, sql } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { currentOffice } from "../auth/plugin.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { problemSchema } from "../problem.js"
import type { Authenticate } from "./reference.js"

export interface DashboardRoutesOptions {
  db: Db
  authenticate: Authenticate[]
}

/** Same windows as painel-clientes' exporter (pipeline/exportar.py). */
const REALISED_DAYS = 90
const FORECAST_DAYS = 30
const TOP_OVERDUE = 10
const TOP_CATEGORIES = 5
/** Data older than this is flagged `desatualizado` (PNL-02.4): two missed daily runs. */
export const STALE_AFTER_HOURS = 48

const idParams = z.object({ id: z.uuid() })
const authErrors = { 400: problemSchema, 401: problemSchema, 403: problemSchema }
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

type Row = Record<string, unknown>
async function rows<T extends Row>(tx: OfficeTx, query: SQL): Promise<T[]> {
  const result = await tx.execute(query)
  return result.rows as T[]
}

type Totals = { mes: string; receita: number; despesa: number; resultado: number }

/** "2026-01", -1 -> "2025-12". */
function shiftMonth(month: string, by: number): string {
  const [year = 0, number = 1] = month.split("-").map(Number)
  const total = year * 12 + number - 1 + by
  return `${String(Math.floor(total / 12))}-${String((total % 12) + 1).padStart(2, "0")}`
}

// Amounts leave Postgres as float8 already rounded to 2 decimals (numeric(15,2)); the API does no
// arithmetic on them, sums and counts run in SQL.
async function load(tx: OfficeTx, clientId: string): Promise<ClientDashboard | null> {
  const [client] = await rows(tx, sql`select 1 from clients where id = ${clientId}`)
  if (client === undefined) throw httpError(404, "Client not found.")

  const [run] = await rows<{
    ref: string
    finished: string
    regime: string | null
    stale: boolean
  }>(
    tx,
    sql`select to_char(coalesce(reference_date, (finished_at at time zone 'UTC')::date), 'YYYY-MM-DD') as ref,
          to_char(finished_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as finished,
          regime, finished_at < now() - make_interval(hours => ${STALE_AFTER_HOURS}) as stale
        from dashboard_refresh_runs
        where client_id = ${clientId} and status = 'succeeded' and finished_at is not null
        order by finished_at desc limit 1`,
  )
  if (run === undefined) return null
  const ref = run.ref
  // The latest run of any status, so a failure after the last load shows on the page.
  const [last] = await rows<{ status: ClientDashboard["meta"]["ultima_execucao"] }>(
    tx,
    sql`select status from dashboard_refresh_runs where client_id = ${clientId}
        order by coalesce(finished_at, started_at, created_at) desc limit 1`,
  )

  const monthly = await rows<Totals>(
    tx,
    sql`select to_char(dt_inicio_mes, 'YYYY-MM') as mes, vl_receita::float8 as receita,
          vl_despesa::float8 as despesa, vl_resultado::float8 as resultado
        from dashboard_monthly_results
        where client_id = ${clientId} and dt_inicio_mes <= ${ref}::date
        order by dt_inicio_mes`,
  )
  if (monthly.length === 0) return null

  const cashFlow = await rows<ClientDashboard["fluxo_caixa_diario"][number]>(
    tx,
    sql`select to_char(d, 'YYYY-MM-DD') as data, d > ${ref}::date as previsao,
          coalesce(f.vl_entrada_realizada, 0)::float8 as entrada_realizada,
          coalesce(f.vl_saida_realizada, 0)::float8 as saida_realizada,
          coalesce(f.vl_entrada_prevista, 0)::float8 as entrada_prevista,
          coalesce(f.vl_saida_prevista, 0)::float8 as saida_prevista
        from generate_series(${ref}::date - ${REALISED_DAYS - 1}::int,
                             ${ref}::date + ${FORECAST_DAYS}::int, interval '1 day') as g(d)
        left join dashboard_daily_cash_flow f on f.client_id = ${clientId} and f.dt_data = g.d::date
        order by d`,
  )

  const overdue = async (type: "RECEITA" | "DESPESA") => {
    const [summary] = await rows<{ quantidade: number; total: number }>(
      tx,
      sql`select count(*)::int as quantidade, coalesce(sum(vl_lancamento), 0)::float8 as total
          from dashboard_overdue_entries where client_id = ${clientId} and tp_lancamento = ${type}`,
    )
    const top = await rows<ClientDashboard["vencidos"]["pagar"]["top"][number]>(
      tx,
      sql`select id_lancamento as id, nm_contraparte as contraparte, nm_categoria as categoria,
            to_char(dt_vencimento, 'YYYY-MM-DD') as vencimento, nr_dias_atraso as dias_atraso,
            vl_lancamento::float8 as valor
          from dashboard_overdue_entries where client_id = ${clientId} and tp_lancamento = ${type}
          order by vl_lancamento desc, dt_vencimento, id_lancamento limit ${TOP_OVERDUE}`,
    )
    return { quantidade: summary?.quantidade ?? 0, total: summary?.total ?? 0, top }
  }

  const categories = await rows<{ mes: string; tipo: string; categoria: string; valor: number }>(
    tx,
    sql`select to_char(dt_inicio_mes, 'YYYY-MM') as mes, tp_lancamento as tipo,
          nm_categoria as categoria, vl_total::float8 as valor
        from dashboard_category_totals
        where client_id = ${clientId} and dt_inicio_mes <= ${ref}::date
          and nr_posicao <= ${TOP_CATEGORIES}
        order by dt_inicio_mes, tp_lancamento, nr_posicao`,
  )
  const byMonth = new Map<string, ClientDashboard["top_categorias"][number]>()
  for (const { mes, tipo, categoria, valor } of categories) {
    const item = byMonth.get(mes) ?? { mes, receita: [], despesa: [] }
    item[tipo === "RECEITA" ? "receita" : "despesa"].push({ categoria, valor })
    byMonth.set(mes, item)
  }

  // Opening balance (INT-01.4, Conta Azul only): projected = balance + net of the forecast days,
  // summed in numeric so no float arithmetic touches the amounts.
  const [saldo] = await rows<NonNullable<ClientDashboard["saldo"]>>(
    tx,
    sql`select to_char(b.dt_saldo, 'YYYY-MM-DD') as dt_saldo, b.vl_saldo::float8 as atual,
          to_char(${ref}::date + ${FORECAST_DAYS}::int, 'YYYY-MM-DD') as dt_previsto,
          (b.vl_saldo + coalesce((
            select sum(f.vl_entrada_prevista - f.vl_saida_prevista)
            from dashboard_daily_cash_flow f
            where f.client_id = ${clientId} and f.dt_data > ${ref}::date
              and f.dt_data <= ${ref}::date + ${FORECAST_DAYS}::int), 0))::float8 as previsto
        from dashboard_cash_balances b where b.client_id = ${clientId}`,
  )

  // Comparison blocks are zero-filled when the month is missing, like the exporter.
  const current = ref.slice(0, 7)
  const totals = (mes: string): Totals =>
    monthly.find((m) => m.mes === mes) ?? { mes, receita: 0, despesa: 0, resultado: 0 }

  return {
    meta: {
      dt_referencia: ref,
      dt_atualizacao: run.finished,
      regime: run.regime === "competencia" ? "competencia" : "caixa",
      moeda: "BRL",
      ultima_execucao: last?.status ?? "succeeded",
      desatualizado: run.stale,
    },
    resultado_mensal: monthly,
    comparativo: {
      atual: totals(current),
      mes_anterior: totals(shiftMonth(current, -1)),
      mesmo_mes_ano_anterior: totals(shiftMonth(current, -12)),
    },
    fluxo_caixa_diario: cashFlow,
    vencidos: { receber: await overdue("RECEITA"), pagar: await overdue("DESPESA") },
    top_categorias: [...byMonth.values()],
    ...(saldo === undefined ? {} : { saldo }),
  }
}

/**
 * Financial dashboard of a client (PNL-03.2): the marts of the latest successful refresh, in the
 * shape painel-clientes exports. 204 while the client has no successful load yet. Office members
 * read it under row-level security, like the mapping.
 */
export const dashboardRoutes: FastifyPluginAsyncZod<DashboardRoutesOptions> = (app, options) => {
  const { db } = options

  app.get(
    "/v1/clients/:id/dashboard",
    {
      preHandler: options.authenticate,
      schema: {
        tags: ["clients"],
        summary: "Financial dashboard data of the client (204 before the first load)",
        params: idParams,
        response: {
          200: clientDashboardSchema,
          204: z.null().describe("No successful load yet"),
          ...authErrors,
          404: problemSchema,
        },
      },
    },
    async (request, reply) => {
      const data = await withOffice(db, currentOffice(request).id, (tx) =>
        load(tx, request.params.id),
      )
      if (data === null) return reply.code(204).send(null)
      return reply.send(data)
    },
  )

  return Promise.resolve()
}
