import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { OfficeRole } from "../../src/auth/roles.js"
import { errorHandler } from "../../src/problem.js"
import { dashboardMappingRoutes } from "../../src/routes/dashboard-mapping.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and example column names only.
let db: TestDatabase
let app: FastifyInstance
let officeA: string
let officeB: string
let clientA: string
const owner = randomUUID()
const accountant = randomUUID()

const mapping = {
  tipo: "csv",
  mapeamento_colunas: {
    dt_vencimento: "Vencimento",
    vl_lancamento: "Valor (R$)",
    tp_lancamento: "Tipo",
    nm_categoria: "Categoria",
  },
  separador: ";",
  kpis_ativos: ["receita", "despesa"],
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Mapeamento A")
  officeB = await createOffice(db.app, "Escritório Mapeamento B")
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTMP00000001",
    legalName: "Empresa Mapeamento Fictícia",
  })
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    const role = String(request.headers["x-role"]) as OfficeRole
    request.office = {
      id: String(request.headers["x-office"]),
      role,
      userId: role === "owner" ? owner : accountant,
    }
    return Promise.resolve(undefined)
  }
  await app.register(dashboardMappingRoutes, { db: db.app, authenticate: [authenticate] })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

function call(
  office: string,
  method: "GET" | "PUT",
  options: { payload?: object; ifMatch?: string; role?: OfficeRole } = {},
) {
  return app.inject({
    method,
    url: `/v1/clients/${clientA}/dashboard-mapping`,
    headers: {
      "x-office": office,
      "x-role": options.role ?? "owner",
      ...(options.ifMatch === undefined ? {} : { "if-match": options.ifMatch }),
    },
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  })
}

/** Audit events about clientA, read as superuser; failed or rejected saves leave none. */
async function events() {
  const res = await db.admin.query<{
    action: string
    actor_user_id: string
    actor_role: string
    metadata: unknown
  }>(
    "select action, actor_user_id, actor_role, metadata from audit_events where resource_id = $1 order by occurred_at",
    [clientA],
  )
  return res.rows
}

describe("dashboard mapping routes", () => {
  it("returns version 0 before the first save", async () => {
    const res = await call(officeA, "GET")
    expect(res.statusCode).toBe(200)
    expect(res.headers.etag).toBe('"0"')
    expect(res.json()).toMatchObject({ clientId: clientA, version: 0, config: null })
  })

  it("requires If-Match", async () => {
    expect((await call(officeA, "PUT", { payload: mapping })).statusCode).toBe(428)
  })

  it("rejects an invalid mapping with 400", async () => {
    const bad = { ...mapping, mapeamento_colunas: { dt_vencimento: "Vencimento" } }
    expect((await call(officeA, "PUT", { payload: bad, ifMatch: '"0"' })).statusCode).toBe(400)
  })

  it("creates the mapping with defaults and returns it on GET", async () => {
    const put = await call(officeA, "PUT", { payload: mapping, ifMatch: '"0"' })
    expect(put.statusCode).toBe(200)
    expect(put.headers.etag).toBe('"1"')
    expect(put.json()).toMatchObject({
      version: 1,
      config: { ...mapping, regime: "caixa", formato_numero: "br", formato_data: "dd/mm/aaaa" },
    })
    expect((await call(officeA, "GET")).json()).toEqual(put.json())
  })

  it("rejects a stale version with 412", async () => {
    expect((await call(officeA, "PUT", { payload: mapping, ifMatch: '"0"' })).statusCode).toBe(412)
  })

  it("lets an accountant replace it", async () => {
    const contaAzul = { tipo: "contaazul", regime: "competencia", kpis_ativos: ["resultado"] }
    const res = await call(officeA, "PUT", {
      payload: contaAzul,
      ifMatch: '"1"',
      role: "accountant",
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ version: 2, config: contaAzul })
  })

  it("audits each save with the actor and the version only", async () => {
    const rows = await events()
    expect(rows).toEqual([
      {
        action: "client.dashboard_mapping_updated",
        actor_user_id: owner,
        actor_role: "owner",
        metadata: { version: 1 },
      },
      {
        action: "client.dashboard_mapping_updated",
        actor_user_id: accountant,
        actor_role: "accountant",
        metadata: { version: 2 },
      },
    ])
    expect(JSON.stringify(rows)).not.toContain("Vencimento")
  })

  it("hides the mapping from another office", async () => {
    expect((await call(officeB, "GET")).statusCode).toBe(404)
    const put = await call(officeB, "PUT", { payload: mapping, ifMatch: '"2"' })
    expect(put.statusCode).toBe(404)
  })
})
