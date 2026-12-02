import { randomUUID } from "node:crypto"
import { clientDashboardSchema } from "@trs/shared-types"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { errorHandler } from "../../src/problem.js"
import { dashboardRoutes } from "../../src/routes/dashboard.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and invented amounts only. Mart rows are seeded as the
// superuser, standing in for the refresh job (PNL-01.3).
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let loaded: string
let empty: string
let fresh: string

async function seed(officeId: string, clientId: string) {
  const q = (text: string, values: unknown[]) => db.admin.query(text, values)
  // An older run and a failed newer one: only the latest succeeded run gives the dates.
  await q(
    `insert into dashboard_refresh_runs (office_id, client_id, source, status, reference_date, regime, finished_at)
     values ($1, $2, 'upload', 'succeeded', '2026-09-30', 'caixa', '2026-10-01T03:00:00Z'),
            ($1, $2, 'upload', 'failed', '2026-11-30', 'caixa', '2026-12-01T03:00:00Z')`,
    [officeId, clientId],
  )
  const run = await q(
    `insert into dashboard_refresh_runs (office_id, client_id, source, status, reference_date, regime, finished_at)
     values ($1, $2, 'upload', 'succeeded', '2026-10-31', 'competencia', '2026-11-01T06:30:00Z') returning id`,
    [officeId, clientId],
  )
  const keys = [officeId, clientId, (run.rows[0] as { id: string }).id]
  await q(
    `insert into dashboard_monthly_results (office_id, client_id, refresh_run_id, dt_inicio_mes, vl_receita, vl_despesa, vl_resultado)
     values ($1, $2, $3, '2025-10-01', '900.00', '400.00', '500.00'),
            ($1, $2, $3, '2026-09-01', '1000.50', '700.25', '300.25'),
            ($1, $2, $3, '2026-10-01', '1200.00', '800.00', '400.00'),
            ($1, $2, $3, '2026-11-01', '50.00', '0.00', '50.00')`,
    keys,
  )
  await q(
    `insert into dashboard_daily_cash_flow (office_id, client_id, refresh_run_id, dt_data,
       vl_entrada_realizada, vl_saida_realizada, vl_saldo_realizado,
       vl_entrada_prevista, vl_saida_prevista, vl_saldo_previsto)
     values ($1, $2, $3, '2026-10-31', '300.00', '100.00', '200.00', '0', '0', '0'),
            ($1, $2, $3, '2026-11-05', '0', '0', '0', '250.00', '50.00', '200.00')`,
    keys,
  )
  await q(
    `insert into dashboard_overdue_entries (office_id, client_id, refresh_run_id, id_lancamento,
       tp_lancamento, nm_categoria, nm_contraparte, dt_vencimento, vl_lancamento, nr_dias_atraso)
     select $1, $2, $3, 'P' || n, 'DESPESA', 'Fornecedores', 'Fornecedor Fictício ' || n,
            '2026-10-01', (n * 10)::numeric, 30
     from generate_series(1, 12) as n`,
    keys,
  )
  await q(
    `insert into dashboard_category_totals (office_id, client_id, refresh_run_id, dt_inicio_mes,
       tp_lancamento, nm_categoria, vl_total, nr_posicao)
     values ($1, $2, $3, '2026-10-01', 'RECEITA', 'Vendas', '1200.00', 1),
            ($1, $2, $3, '2026-10-01', 'DESPESA', 'Aluguel', '500.00', 1),
            ($1, $2, $3, '2026-10-01', 'DESPESA', 'Energia', '300.00', 2),
            ($1, $2, $3, '2026-10-01', 'DESPESA', 'Outros', '10.00', 6)`,
    keys,
  )
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Painel Leitura A")
  officeB = await createOffice(db.app, "Escritório Painel Leitura B")
  loaded = await createClient(db.app, officeA, {
    cnpj: "TESTDB00000001",
    legalName: "Empresa Painel Fictícia",
  })
  empty = await createClient(db.app, officeA, {
    cnpj: "TESTDB00000002",
    legalName: "Empresa Sem Carga Fictícia",
  })
  await seed(officeA, loaded)
  fresh = await createClient(db.app, officeA, {
    cnpj: "TESTDB00000003",
    legalName: "Empresa Recente Fictícia",
  })
  const run = await db.admin.query(
    `insert into dashboard_refresh_runs (office_id, client_id, source, status, reference_date, regime, finished_at)
     values ($1, $2, 'upload', 'succeeded', '2026-10-31', 'caixa', now() - interval '47 hours') returning id`,
    [officeA, fresh],
  )
  await db.admin.query(
    `insert into dashboard_monthly_results (office_id, client_id, refresh_run_id, dt_inicio_mes, vl_receita, vl_despesa, vl_resultado)
     values ($1, $2, $3, '2026-10-01', '10.00', '5.00', '5.00')`,
    [officeA, fresh, (run.rows[0] as { id: string }).id],
  )
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    const id = String(request.headers["x-office"])
    request.office = { id, role: "owner", userId: randomUUID() }
    return Promise.resolve(undefined)
  }
  await app.register(dashboardRoutes, { db: db.app, authenticate: [authenticate] })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

const get = (office: string, client: string) =>
  app.inject({
    method: "GET",
    url: `/v1/clients/${client}/dashboard`,
    headers: { "x-office": office },
  })

describe("GET /v1/clients/:id/dashboard", () => {
  it("returns the marts of the latest successful refresh in the export shape", async () => {
    const response = await get(officeA, loaded)
    expect(response.statusCode).toBe(200)
    const data = clientDashboardSchema.parse(response.json())
    expect(data.meta).toEqual({
      dt_referencia: "2026-10-31",
      dt_atualizacao: "2026-11-01T06:30:00Z",
      regime: "competencia",
      moeda: "BRL",
      // A failed run after the last load, which finished more than 48 h ago.
      ultima_execucao: "failed",
      desatualizado: true,
    })
    // Months after the reference month are left out.
    expect(data.resultado_mensal.map((m) => m.mes)).toEqual(["2025-10", "2026-09", "2026-10"])
    expect(data.comparativo).toEqual({
      atual: { mes: "2026-10", receita: 1200, despesa: 800, resultado: 400 },
      mes_anterior: { mes: "2026-09", receita: 1000.5, despesa: 700.25, resultado: 300.25 },
      mesmo_mes_ano_anterior: { mes: "2025-10", receita: 900, despesa: 400, resultado: 500 },
    })
  })

  it("zero-fills 90 realised and 30 forecast days", async () => {
    const response = await get(officeA, loaded)
    const days = clientDashboardSchema.parse(response.json()).fluxo_caixa_diario
    expect(days).toHaveLength(120)
    expect(days[0]?.data).toBe("2026-08-03")
    expect(days.filter((d) => !d.previsao).at(-1)).toMatchObject({
      data: "2026-10-31",
      entrada_realizada: 300,
      saida_realizada: 100,
    })
    expect(days.find((d) => d.data === "2026-11-05")).toMatchObject({
      previsao: true,
      entrada_prevista: 250,
      saida_prevista: 50,
    })
    expect(days.at(-1)).toMatchObject({ data: "2026-11-30", entrada_prevista: 0 })
  })

  it("summarises overdue entries and ranks the top ten and top five categories", async () => {
    const data = clientDashboardSchema.parse((await get(officeA, loaded)).json())
    expect(data.vencidos.pagar.quantidade).toBe(12)
    expect(data.vencidos.pagar.total).toBe(780)
    expect(data.vencidos.pagar.top).toHaveLength(10)
    expect(data.vencidos.pagar.top[0]).toMatchObject({ id: "P12", valor: 120, dias_atraso: 30 })
    expect(data.vencidos.receber).toEqual({ quantidade: 0, total: 0, top: [] })
    expect(data.top_categorias).toEqual([
      {
        mes: "2026-10",
        receita: [{ categoria: "Vendas", valor: 1200 }],
        despesa: [
          { categoria: "Aluguel", valor: 500 },
          { categoria: "Energia", valor: 300 },
        ],
      },
    ])
  })

  it("adds the opening and projected balance only when a balance was loaded", async () => {
    expect(clientDashboardSchema.parse((await get(officeA, loaded)).json()).saldo).toBeUndefined()
    await db.admin.query(
      `insert into dashboard_cash_balances (office_id, client_id, refresh_run_id, dt_saldo, vl_saldo, nr_contas)
       select office_id, client_id, refresh_run_id, '2026-10-31', '1000.10', 2
       from dashboard_monthly_results where client_id = $1 limit 1`,
      [loaded],
    )
    const data = clientDashboardSchema.parse((await get(officeA, loaded)).json())
    // 1000.10 + (250.00 - 50.00) due on 2026-11-05, inside the 30 forecast days.
    expect(data.saldo).toEqual({
      dt_saldo: "2026-10-31",
      atual: 1000.1,
      dt_previsto: "2026-11-30",
      previsto: 1200.1,
    })
  })

  it("does not flag a recent successful load", async () => {
    const data = clientDashboardSchema.parse((await get(officeA, fresh)).json())
    expect(data.meta).toMatchObject({ ultima_execucao: "succeeded", desatualizado: false })
  })

  it("answers 204 while the client has no successful load", async () => {
    expect((await get(officeA, empty)).statusCode).toBe(204)
  })

  it("hides another office's client", async () => {
    expect((await get(officeB, loaded)).statusCode).toBe(404)
  })
})
