import { sql } from "drizzle-orm"
import { type NodePgDatabase, drizzle } from "drizzle-orm/node-postgres"
import pg from "pg"
import { z } from "zod"
import { authSchema } from "./auth-schema.js"
import * as schema from "./schema.js"

type Drizzle = NodePgDatabase<typeof schema>

/** Query builder over the better-auth tables only (no row-level security, see auth-schema.ts). */
export type AuthDatabase = NodePgDatabase<typeof authSchema>

/** Transaction handed to `withOffice` callbacks: every query in it is scoped to one office. */
export type OfficeTx = Parameters<Parameters<Drizzle["transaction"]>[0]>[0]

/** Database handle. Opaque on purpose: there is no query path that skips withOffice(). */
export interface Db {
  /** Closes the pool (graceful shutdown, tests). */
  close(): Promise<void>
}

// Module-private: code outside this file reaches the query builder only through withOffice().
const handles = new WeakMap<Db, Drizzle>()
const authHandles = new WeakMap<Db, AuthDatabase>()

/**
 * Connects lazily as the application role (`DATABASE_URL`, a member of `trs_app`): no connection
 * is opened until the first query.
 */
export function createDb(connectionString: string, options: { max?: number } = {}): Db {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 })
  const db: Db = { close: () => pool.end() }
  handles.set(db, drizzle({ client: pool, schema }))
  authHandles.set(db, drizzle({ client: pool, schema: authSchema }))
  return db
}

/**
 * The better-auth tables, for the auth adapter and the session bridge (src/auth). Its schema holds
 * no tenant table, and those tables answer zero rows outside withOffice() anyway.
 */
export function authDatabase(db: Db): AuthDatabase {
  const handle = authHandles.get(db)
  if (handle === undefined) throw new TypeError("Not a database created by createDb().")
  return handle
}

const officeIdSchema = z.uuid()

/**
 * Runs `fn` in a transaction whose queries see and write only the rows of `officeId`. The id is
 * bound as a parameter of `set_config(..., true)` (the SQL form of SET LOCAL), so it ends with the
 * transaction and never leaks to the next user of the pooled connection.
 */
export async function withOffice<T>(
  db: Db,
  officeId: string,
  fn: (tx: OfficeTx) => Promise<T>,
): Promise<T> {
  const id = officeIdSchema.parse(officeId)
  const handle = handles.get(db)
  if (handle === undefined) throw new TypeError("Not a database created by createDb().")
  return await handle.transaction(async (tx) => {
    await tx.execute(sql`select pg_catalog.set_config('app.office_id', ${id}, true)`)
    return fn(tx)
  })
}

/** Row returned by `public.api_key_by_lookup_id()` (0019_api_keys.sql). */
const apiKeyLookupRowSchema = z.object({
  id: z.uuid(),
  office_id: z.uuid(),
  client_id: z.uuid(),
  environment: z.string(),
  secret_hash: z.string(),
  scopes: z.array(z.string()),
  // drizzle's node-postgres session returns timestamptz as text, so coerce.
  expires_at: z.coerce.date().nullable(),
  revoked_at: z.coerce.date().nullable(),
})
export type ApiKeyLookupRow = z.output<typeof apiKeyLookupRowSchema>

/**
 * The key with this public lookup id, read before any office is known (Bearer authentication).
 * Goes through the SECURITY DEFINER function, which returns one row at most; every other read of
 * `api_keys` stays under row-level security.
 */
export async function findApiKeyByLookupId(
  db: Db,
  lookupId: string,
): Promise<ApiKeyLookupRow | undefined> {
  const handle = handles.get(db)
  if (handle === undefined) throw new TypeError("Not a database created by createDb().")
  const result = await handle.execute<Record<string, unknown>>(
    sql`select * from public.api_key_by_lookup_id(${lookupId})`,
  )
  const row = result.rows[0]
  return row === undefined ? undefined : apiKeyLookupRowSchema.parse(row)
}

/** Row returned by `public.simulation_by_share_token()` (0024_simulation_share_links.sql). */
const sharedSimulationRowSchema = z.object({
  label: z.string().nullable(),
  scenarios: z.array(z.enum(schema.SIMULATION_SCENARIOS)),
  from_year: z.number().int(),
  to_year: z.number().int(),
  result: z.record(z.string(), z.unknown()),
  engine_tags: z.array(z.string()),
  rule_versions: z.array(z.string()),
  provisional: z.boolean(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
})
export type SharedSimulationRow = z.output<typeof sharedSimulationRowSchema>

/**
 * The finished simulation behind an active share link (BE-02.6), read without any office. Goes
 * through the SECURITY DEFINER function, which returns one row at most and checks expiry and
 * revocation; every other read of `simulations` stays under row-level security.
 */
export async function findSharedSimulation(
  db: Db,
  tokenHash: string,
): Promise<SharedSimulationRow | undefined> {
  const handle = handles.get(db)
  if (handle === undefined) throw new TypeError("Not a database created by createDb().")
  const result = await handle.execute<Record<string, unknown>>(
    sql`select * from public.simulation_by_share_token(${tokenHash})`,
  )
  const row = result.rows[0]
  return row === undefined ? undefined : sharedSimulationRowSchema.parse(row)
}

/** Row returned by `public.connector_pairing_code_redeem()` (0025_connector_tokens.sql). */
const redeemedPairingCodeSchema = z.object({
  id: z.uuid(),
  office_id: z.uuid(),
  name: z.string(),
  replaces_token_id: z.uuid().nullable(),
})
export type RedeemedPairingCode = z.output<typeof redeemedPairingCodeSchema>

/**
 * Consumes the unused, unexpired pairing code with the given hash (DOM-03.1) and, when one exists,
 * runs `fn` in the same transaction under that code's office. If `fn` throws, the code stays
 * unused. Answers undefined, without running `fn`, for an unknown, used or expired code.
 */
export async function withRedeemedPairingCode<T>(
  db: Db,
  codeHash: string,
  fn: (tx: OfficeTx, code: RedeemedPairingCode) => Promise<T>,
): Promise<T | undefined> {
  const handle = handles.get(db)
  if (handle === undefined) throw new TypeError("Not a database created by createDb().")
  return await handle.transaction(async (tx) => {
    const result = await tx.execute<Record<string, unknown>>(
      sql`select * from public.connector_pairing_code_redeem(${codeHash})`,
    )
    const row = result.rows[0]
    if (row === undefined) return undefined
    const code = redeemedPairingCodeSchema.parse(row)
    await tx.execute(sql`select pg_catalog.set_config('app.office_id', ${code.office_id}, true)`)
    return fn(tx, code)
  })
}
