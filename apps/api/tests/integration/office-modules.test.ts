import { randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withOffice } from "../../src/db/client.js"
import { officeModules } from "../../src/db/schema.js"
import {
  MODULE_NOT_ENABLED,
  activeModuleClients,
  enabledModules,
  requireModule,
} from "../../src/office/modules.js"
import { errorHandler } from "../../src/problem.js"
import { dashboardRoutes } from "../../src/routes/dashboard.js"
import {
  INSUFFICIENT_PRIVILEGE,
  type TestDatabase,
  createClient,
  createOffice,
  pgErrorCode,
  setupTestDatabase,
} from "./database.js"

// Fictional offices and generated test CNPJs only. Module rows are written as the superuser,
// standing in for the manual runbook (docs/runbooks/office-modules.md).
let db: TestDatabase
let app: FastifyInstance
let withPainel: string
let without: string
let client: string

beforeAll(async () => {
  db = await setupTestDatabase()
  withPainel = await createOffice(db.app, "Escritório Módulos Com Painel")
  without = await createOffice(db.app, "Escritório Módulos Sem Painel")
  client = await createClient(db.app, withPainel, {
    cnpj: "TESTMD00000001",
    legalName: "Empresa Módulos Fictícia",
  })
  await db.admin.query(
    `insert into office_modules (office_id, module, note) values ($1, 'painel', 'test')`,
    [withPainel],
  )
  await db.admin.query(
    `insert into dashboard_client_mappings (office_id, client_id, config) values ($1, $2, '{}')`,
    [withPainel, client],
  )
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    request.office = {
      id: String(request.headers["x-office"]),
      role: "owner",
      userId: randomUUID(),
    }
    return Promise.resolve(undefined)
  }
  await app.register(dashboardRoutes, {
    db: db.app,
    authenticate: [authenticate, requireModule(db.app, "painel")],
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await db.close()
})

const get = (office: string, clientId: string) =>
  app.inject({
    method: "GET",
    url: `/v1/clients/${clientId}/dashboard`,
    headers: { "x-office": office },
  })

describe("requireModule", () => {
  it("answers 403 MODULE_NOT_ENABLED when the office lacks the module", async () => {
    const response = await get(without, randomUUID())
    expect(response.statusCode).toBe(403)
    expect(response.headers["content-type"]).toContain("application/problem+json")
    expect(response.json()).toMatchObject({ status: 403, code: MODULE_NOT_ENABLED })
  })

  it("lets the request through when the office has the module", async () => {
    const response = await get(withPainel, client)
    expect(response.statusCode).not.toBe(403)
  })
})

describe("office_modules", () => {
  it("shows each office only its own modules and the clients in use", async () => {
    expect(await withOffice(db.app, withPainel, enabledModules)).toEqual(["painel"])
    expect(await withOffice(db.app, without, enabledModules)).toEqual([])
    expect(await withOffice(db.app, withPainel, activeModuleClients)).toBe(1)
    expect(await withOffice(db.app, without, activeModuleClients)).toBe(0)
  })

  it("cannot be written by the application role, not even for its own office", async () => {
    const insert = withOffice(db.app, without, (tx) =>
      tx.insert(officeModules).values({ officeId: without, module: "painel" }),
    )
    const error = await insert.catch((e: unknown) => e)
    expect(pgErrorCode(error)).toBe(INSUFFICIENT_PRIVILEGE)
  })

  it("rejects unknown modules", async () => {
    const insert = db.admin.query(
      `insert into office_modules (office_id, module) values ($1, 'outro')`,
      [without],
    )
    const error = await insert.catch((e: unknown) => e)
    expect(pgErrorCode(error)).toBe("23514")
  })
})
