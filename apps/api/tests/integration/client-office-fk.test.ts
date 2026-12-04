import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { withOffice } from "../../src/db/client.js"
import { dashboardClientMappings } from "../../src/db/schema.js"
import {
  FOREIGN_KEY_VIOLATION,
  type TestDatabase,
  createClient,
  createOffice,
  pgErrorCode,
  setupTestDatabase,
} from "./database.js"

// A row of a client-scoped table always belongs to its client's office (0011_client_office_fk.sql).
// The inserts below run as the superuser, so row-level security does not hide the mismatch: only
// the composite foreign key can stop it. Fictional data only.
let db: TestDatabase
let officeA: string
let officeB: string
let clientB: string
/** Client of office B without a fiscal profile (its primary key is the client). */
let clientB2: string
let runB: string

/** Columns besides office_id and client_id that each table needs; `$3` is a run of client B. */
const TABLES: Record<string, { columns: string; values: string }> = {
  client_fiscal_profiles: { columns: "", values: "" },
  client_sales_mix: {
    columns: ", position, operation_type, destination",
    values: ", 1, 'goods', 'intrastate'",
  },
  client_creditable_purchases: {
    columns: ", position, category, amount",
    values: ", 1, 'inputs', '10.00'",
  },
  client_st_products: {
    columns: ", position, ncm, share_percent",
    values: ", 1, '22030000', '1.0000'",
  },
  client_state_benefits: {
    columns: ", position, uf, description, legal_reference",
    values: ", 1, 'SP', 'Fictício', 'Fictícia'",
  },
  dashboard_client_mappings: { columns: ", config", values: ", '{}'" },
  dashboard_uploads: {
    columns: ", storage_path, original_filename, size_bytes, retain_until",
    values: ", 'ficticio/a.xlsx', 'a.xlsx', 1, now()",
  },
  dashboard_refresh_runs: { columns: ", source", values: ", 'upload'" },
  api_keys: {
    columns: ", name, environment, lookup_id, secret_hash, scopes",
    values: ", 'x', 'test', substr(md5(random()::text), 1, 12), repeat('0', 64), '{xml:write}'",
  },
  dashboard_monthly_results: {
    columns: ", refresh_run_id, dt_inicio_mes, vl_receita, vl_despesa, vl_resultado",
    values: ", $3, '2026-10-01', '1.00', '0.00', '1.00'",
  },
  dashboard_daily_cash_flow: {
    columns:
      ", refresh_run_id, dt_data, vl_entrada_realizada, vl_saida_realizada, vl_saldo_realizado, vl_entrada_prevista, vl_saida_prevista, vl_saldo_previsto",
    values: ", $3, '2026-10-01', '0', '0', '0', '0', '0', '0'",
  },
  dashboard_overdue_entries: {
    columns:
      ", refresh_run_id, id_lancamento, tp_lancamento, dt_vencimento, vl_lancamento, nr_dias_atraso",
    values: ", $3, 'L-1', 'RECEITA', '2026-10-01', '1.00', 1",
  },
  dashboard_category_totals: {
    columns: ", refresh_run_id, dt_inicio_mes, tp_lancamento, nm_categoria, vl_total, nr_posicao",
    values: ", $3, '2026-10-01', 'RECEITA', 'Vendas', '1.00', 1",
  },
  dashboard_cash_balances: {
    columns: ", refresh_run_id, dt_saldo, vl_saldo, nr_contas",
    values: ", $3, '2026-10-01', '-1.00', 1",
  },
}

/** Inserts a row as the superuser; returns the violated constraint, or "inserted". */
async function insertAsAdmin(table: string, officeId: string, clientId: string): Promise<string> {
  const { columns, values } = TABLES[table] ?? { columns: "", values: "" }
  const params = values.includes("$3") ? [officeId, clientId, runB] : [officeId, clientId]
  try {
    await db.admin.query(
      `insert into ${table} (office_id, client_id${columns}) values ($1, $2${values})`,
      params,
    )
    return "inserted"
  } catch (error) {
    expect(pgErrorCode(error)).toBe(FOREIGN_KEY_VIOLATION)
    return (error as { constraint?: string }).constraint ?? "unknown"
  }
}

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório FK A")
  officeB = await createOffice(db.app, "Escritório FK B")
  clientB = await createClient(db.app, officeB, { cnpj: "TEST0000000201", legalName: "Fictícia B" })
  clientB2 = await createClient(db.app, officeB, { cnpj: "TEST0000000202", legalName: "Outra B" })
  // Parents of client B in its own office, so only the office mismatch can fail below.
  await db.admin.query(
    "insert into client_fiscal_profiles (office_id, client_id) values ($1, $2)",
    [officeB, clientB],
  )
  const run = await db.admin.query<{ id: string }>(
    "insert into dashboard_refresh_runs (office_id, client_id, source) values ($1, $2, 'upload') returning id",
    [officeB, clientB],
  )
  runB = run.rows[0]?.id ?? ""
})

afterAll(async () => {
  await db.close()
})

describe("client-scoped tables", () => {
  it.each(Object.keys(TABLES))("%s rejects a client of another office", async (table) => {
    const clientId = table === "client_fiscal_profiles" ? clientB2 : clientB
    expect(await insertAsAdmin(table, officeA, clientId)).toBe(`${table}_office_client_fk`)
  })

  it("reject a client of another office through the API role too", async () => {
    const row = { officeId: officeA, clientId: clientB, config: {} }
    const insert = withOffice(db.app, officeA, (tx) =>
      tx.insert(dashboardClientMappings).values(row),
    )
    expect(await insert.then(() => "inserted", pgErrorCode)).toBe(FOREIGN_KEY_VIOLATION)
  })

  it("accept a client of the same office", async () => {
    expect(await insertAsAdmin("dashboard_client_mappings", officeB, clientB)).toBe("inserted")
  })

  it("keep a client from moving to another office while it has rows", async () => {
    const move = db.admin.query("update clients set office_id = $1 where id = $2", [
      officeA,
      clientB,
    ])
    expect(await move.then(() => "updated", pgErrorCode)).toBe(FOREIGN_KEY_VIOLATION)
  })

  it("still delete a client's rows with the client", async () => {
    await db.admin.query("delete from clients where id = $1", [clientB])
    const left = await db.admin.query<{ n: number }>(
      "select (select count(*) from dashboard_refresh_runs where client_id = $1) + (select count(*) from client_fiscal_profiles where client_id = $1) + (select count(*) from dashboard_client_mappings where client_id = $1) as n",
      [clientB],
    )
    expect(Number(left.rows[0]?.n)).toBe(0)
  })
})
