import { randomBytes } from "node:crypto"
import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withOffice } from "../../src/db/client.js"
import { dashboardMonthlyResults, dashboardRefreshRuns } from "../../src/db/schema.js"
import {
  INSUFFICIENT_PRIVILEGE,
  type TestDatabase,
  createClient,
  createOffice,
  pgErrorCode,
  setupTestDatabase,
} from "./database.js"

// Financial dashboard tables (PNL-01.2). Fictional data only.
const JOB_LOGIN_ROLE = "trs_job_it"

let db: TestDatabase
let job: pg.Pool
let officeA: string
let officeB: string
let clientA: string
let clientB: string

const rejection = (run: Promise<unknown>) => run.then(() => "resolved", pgErrorCode)

/** Runs `fn` as the refresh job, bound to one office the way withOffice() binds the API. */
async function asJob<T>(officeId: string, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await job.connect()
  try {
    await client.query("begin")
    await client.query("select set_config('app.office_id', $1, true)", [officeId])
    const result = await fn(client)
    await client.query("commit")
    return result
  } catch (error) {
    await client.query("rollback")
    throw error
  } finally {
    client.release()
  }
}

/** The job records a run and loads one month of the result mart for a client. */
async function loadMonth(officeId: string, clientId: string, receita: string) {
  await asJob(officeId, async (client) => {
    const run = await client.query<{ id: string }>(
      "insert into dashboard_refresh_runs (office_id, client_id, source, status) values ($1, $2, 'upload', 'succeeded') returning id",
      [officeId, clientId],
    )
    await client.query(
      `insert into dashboard_monthly_results
         (office_id, client_id, refresh_run_id, dt_inicio_mes, vl_receita, vl_despesa, vl_resultado)
       values ($1, $2, $3, '2026-10-01', $4, '0.00', $4)`,
      [officeId, clientId, run.rows[0]?.id, receita],
    )
  })
}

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
  job = new pg.Pool({ connectionString: url.toString(), max: 2 })

  officeA = await createOffice(db.app, "Escritório Painel A")
  officeB = await createOffice(db.app, "Escritório Painel B")
  clientA = await createClient(db.app, officeA, { cnpj: "TEST0000000101", legalName: "Fictícia A" })
  clientB = await createClient(db.app, officeB, { cnpj: "TEST0000000102", legalName: "Fictícia B" })
  await loadMonth(officeA, clientA, "1000.00")
  await loadMonth(officeB, clientB, "2000.00")
})

afterAll(async () => {
  await job.end()
  await db.close()
})

describe("dashboard marts", () => {
  it("are read by office members only for their own office", async () => {
    const seenByA = await withOffice(db.app, officeA, (tx) =>
      tx.select().from(dashboardMonthlyResults),
    )
    expect(seenByA.map((r) => [r.clientId, r.vlReceita])).toEqual([[clientA, "1000.00"]])
    const runsByB = await withOffice(db.app, officeB, (tx) =>
      tx.select().from(dashboardRefreshRuns),
    )
    expect(runsByB.map((r) => r.clientId)).toEqual([clientB])
  })

  it("cannot be written by the API role, even for its own office", async () => {
    const run = withOffice(db.app, officeA, (tx) => tx.delete(dashboardMonthlyResults).returning())
    expect(await rejection(run)).toBe(INSUFFICIENT_PRIVILEGE)
  })

  it("are written by the job only for the office it is bound to", async () => {
    const insert = asJob(officeA, (client) =>
      client.query(
        "insert into dashboard_refresh_runs (office_id, client_id, source) values ($1, $2, 'upload')",
        [officeB, clientB],
      ),
    )
    expect(await rejection(insert)).toBe(INSUFFICIENT_PRIVILEGE)
    const deleted = await asJob(officeA, (client) =>
      client.query("delete from dashboard_monthly_results where client_id = $1", [clientB]),
    )
    expect(deleted.rowCount).toBe(0)
  })

  it("are invisible to the job without an office", async () => {
    const client = await job.connect()
    try {
      const res = await client.query<{ n: number }>(
        "select count(*)::int as n from dashboard_monthly_results",
      )
      expect(res.rows[0]?.n).toBe(0)
    } finally {
      client.release()
    }
  })
})

describe("job role", () => {
  it("is not a superuser, cannot bypass RLS and owns no table", async () => {
    const roles = await db.admin.query(
      "select rolname, rolsuper, rolbypassrls from pg_catalog.pg_roles where rolname = 'trs_job'",
    )
    expect(roles.rows).toEqual([{ rolname: "trs_job", rolsuper: false, rolbypassrls: false }])
    const owned = await db.admin.query(
      "select tablename from pg_catalog.pg_tables where tableowner = any($1)",
      [["trs_job", JOB_LOGIN_ROLE]],
    )
    expect(owned.rows).toEqual([])
  })
})
