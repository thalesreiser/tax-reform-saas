import { randomBytes, randomUUID } from "node:crypto"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MemoryStorage, officeBucket } from "../../src/dashboard/storage.js"
import { expireUploads } from "../../src/dashboard/uploads.js"
import { type Db, createDb, withOffice } from "../../src/db/client.js"
import { errorHandler } from "../../src/problem.js"
import { dashboardUploadRoutes } from "../../src/routes/dashboard-uploads.js"
import { type TestDatabase, createClient, createOffice, setupTestDatabase } from "./database.js"

// Fictional companies, generated CNPJs and invented file contents only.
const JOB_LOGIN_ROLE = "trs_job_it"
let db: TestDatabase
let job: Db
let app: FastifyInstance
const storage = new MemoryStorage()
let officeA: string
let officeB: string
let officeC: string
let clientC: string
let clientA: string
const user = randomUUID()

beforeAll(async () => {
  db = await setupTestDatabase()
  const password = randomBytes(24).toString("hex")
  const role = pg.Client.prototype.escapeIdentifier(JOB_LOGIN_ROLE)
  const found = await db.admin.query("select 1 from pg_catalog.pg_roles where rolname = $1", [
    JOB_LOGIN_ROLE,
  ])
  if (found.rowCount === 0) await db.admin.query(`create role ${role} login in role trs_job`)
  await db.admin.query(`alter role ${role} password '${password}'`)
  const url = new URL(process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL ?? "")
  url.username = JOB_LOGIN_ROLE
  url.password = password
  job = createDb(url.toString(), { max: 1 })

  officeA = await createOffice(db.app, "Escritório Upload A")
  officeB = await createOffice(db.app, "Escritório Upload B")
  // Office C was not onboarded: no bucket.
  officeC = await createOffice(db.app, "Escritório Upload C")
  clientC = await createClient(db.app, officeC, {
    cnpj: "TESTUP00000003",
    legalName: "Empresa Sem Painel Fictícia",
  })
  storage.createBucket(officeBucket(officeA))
  storage.createBucket(officeBucket(officeB))
  clientA = await createClient(db.app, officeA, {
    cnpj: "TESTUP00000001",
    legalName: "Empresa Upload Fictícia",
  })
  app = Fastify({ genReqId: () => randomUUID() })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("office", null)
  const authenticate = (request: FastifyRequest) => {
    request.office = { id: String(request.headers["x-office"]), role: "accountant", userId: user }
    return Promise.resolve(undefined)
  }
  await app.register(dashboardUploadRoutes, {
    db: db.app,
    storage,
    authenticate: [authenticate],
    maxBytes: 1024,
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await job.close()
  await db.close()
})

function upload(office: string, filename: string, content: Buffer | string, client = clientA) {
  const boundary = "----trs-test-boundary"
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        "Content-Type: application/octet-stream\r\n\r\n",
    ),
    Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return app.inject({
    method: "POST",
    url: `/v1/clients/${client}/dashboard-uploads`,
    headers: { "x-office": office, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  })
}

/** Objects in office A's bucket. */
const objectsA = () => storage.buckets.get(officeBucket(officeA)) ?? new Map()
const csv = "Vencimento;Valor (R$);Tipo\n2026-10-01;100,00;RECEITA\n"
const auditCount = async () =>
  Number(
    (
      await db.admin.query<{ count: string }>(
        "select count(*) from audit_events where action = 'client.dashboard_file_uploaded' and resource_id = $1",
        [clientA],
      )
    ).rows[0]?.count,
  )

describe("dashboard uploads", () => {
  it("stores a CSV under office/client, records the row and one audit event", async () => {
    const response = await upload(officeA, "lancamentos.csv", csv)
    expect(response.statusCode).toBe(201)
    const body = response.json<{ id: string; status: string; retainUntil: string }>()
    expect(body.status).toBe("pending")
    const days = (Date.parse(body.retainUntil) - Date.now()) / 86_400_000
    expect(Math.round(days)).toBe(90)
    expect(objectsA().has(`${clientA}/${body.id}.csv`)).toBe(true)
    expect(response.body).not.toContain(officeA + "/")
    expect(await auditCount()).toBe(1)
    const event = await db.admin.query("select metadata from audit_events where resource_id = $1", [
      clientA,
    ])
    expect(JSON.stringify(event.rows)).not.toContain("lancamentos")
  })

  it("accepts an XLSX (ZIP signature)", async () => {
    const xlsx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(20)])
    expect((await upload(officeA, "Planilha.XLSX", xlsx)).statusCode).toBe(201)
  })

  it("rejects other extensions, fake XLSX, binary CSV and files over the limit", async () => {
    const before = objectsA().size
    expect((await upload(officeA, "notas.txt", csv)).statusCode).toBe(415)
    expect((await upload(officeA, "falsa.xlsx", csv)).statusCode).toBe(422)
    expect((await upload(officeA, "bin.csv", Buffer.from([0x41, 0x00, 0x42]))).statusCode).toBe(422)
    expect((await upload(officeA, "grande.csv", "a".repeat(2048))).statusCode).toBe(413)
    expect(objectsA().size).toBe(before)
    expect(await auditCount()).toBe(2)
  })

  it("hides the client from another office", async () => {
    const before = objectsA().size
    expect((await upload(officeB, "lancamentos.csv", csv)).statusCode).toBe(404)
    expect(objectsA().size).toBe(before)
    const list = await app.inject({
      method: "GET",
      url: `/v1/clients/${clientA}/dashboard-uploads`,
      headers: { "x-office": officeB },
    })
    expect(list.statusCode).toBe(404)
  })

  it("answers 503 without a row when the office's bucket was not set up", async () => {
    const response = await upload(officeC, "lancamentos.csv", csv, clientC)
    expect(response.statusCode).toBe(503)
    expect(response.json<{ detail: string }>().detail).toBe(
      "Painel não implantado para este escritório.",
    )
    expect(response.body).not.toContain(officeC)
    const rows = await db.admin.query("select 1 from dashboard_uploads where client_id = $1", [
      clientC,
    ])
    expect(rows.rowCount).toBe(0)
  })

  it("lists the client's uploads, newest first", async () => {
    const list = await app.inject({
      method: "GET",
      url: `/v1/clients/${clientA}/dashboard-uploads`,
      headers: { "x-office": officeA },
    })
    expect(list.statusCode).toBe(200)
    const names = list.json<{ items: { originalFilename: string }[] }>().items
    expect(names.map((i) => i.originalFilename)).toEqual(["Planilha.XLSX", "lancamentos.csv"])
  })

  it("retention deletes due objects and marks them expired, as the job role", async () => {
    const later = new Date(Date.now() + 91 * 86_400_000)
    expect(await withOffice(job, officeB, (tx) => expireUploads(tx, storage, officeB, later))).toBe(0)
    expect(await withOffice(job, officeA, (tx) => expireUploads(tx, storage, officeA, new Date()))).toBe(0)
    expect(await withOffice(job, officeA, (tx) => expireUploads(tx, storage, officeA, later))).toBe(2)
    expect(objectsA().size).toBe(0)
    const rows = await db.admin.query("select status from dashboard_uploads where client_id = $1", [
      clientA,
    ])
    expect(rows.rows.map((r: { status: string }) => r.status)).toEqual(["expired", "expired"])
    expect(await withOffice(job, officeA, (tx) => expireUploads(tx, storage, officeA, later))).toBe(0)
  })
})
