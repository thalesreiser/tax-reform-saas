import { eq, sql } from "drizzle-orm"
import type { FastifyRequest } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import { normalizeCnpj } from "../clients/cnpj.js"
import { BucketMissingError, type UploadStorage, officeBucket } from "../dashboard/storage.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { clients, dashboardUploads } from "../db/schema.js"
import { problemSchema } from "../problem.js"
import { requireOwner } from "./office-settings.js"
import type { Authenticate } from "./reference.js"

export interface ClientDataRoutesOptions {
  db: Db
  /** Storage of the dashboard uploads (raw files of the client). */
  storage: UploadStorage
  authenticate: Authenticate[]
}

/**
 * Tables holding a client's rows through a `client_id` column; all of them cascade from `clients`
 * (docs/data-map.md). `api_keys`, `api_usage` and `audit_events` are read separately below.
 */
export const CLIENT_TABLES = [
  "client_fiscal_profiles",
  "client_sales_mix",
  "client_creditable_purchases",
  "client_st_products",
  "client_state_benefits",
  "simulations",
  "dashboard_client_mappings",
  "dashboard_uploads",
  "dashboard_refresh_runs",
  "dashboard_monthly_results",
  "dashboard_daily_cash_flow",
  "dashboard_overdue_entries",
  "dashboard_category_totals",
  "dashboard_cash_balances",
] as const

type Rows = Record<string, unknown>[]

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

const idParams = z.object({ id: z.uuid() })
const authErrors = { 400: problemSchema, 401: problemSchema, 403: problemSchema }
const fileSchema = z.object({
  uploadId: z.uuid(),
  originalFilename: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.iso.datetime(),
  retainUntil: z.iso.datetime(),
})

export const exportSchema = z.object({
  formatVersion: z.literal(1),
  exportedAt: z.iso.datetime(),
  clientId: z.uuid(),
  /** Table name -> rows, columns as stored. Key secrets are never exported. */
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  /** Raw files in Storage (dashboard uploads), metadata only. */
  files: z.array(fileSchema),
})

async function rows(tx: OfficeTx, query: ReturnType<typeof sql>): Promise<Rows> {
  const result = await tx.execute(query)
  return result.rows
}

async function collect(tx: OfficeTx, clientId: string) {
  const tables: Record<string, Rows> = {}
  tables.clients = await rows(tx, sql`select * from clients where id = ${clientId}`)
  for (const table of CLIENT_TABLES) {
    tables[table] = await rows(
      tx,
      sql`select * from ${sql.identifier(table)} where client_id = ${clientId}`,
    )
  }
  tables.api_keys = await rows(
    tx,
    sql`select id, client_id, name, environment, lookup_id, scopes, created_by, created_at,
      expires_at, last_used_at, revoked_at, revoked_by, rotated_from_id
      from api_keys where client_id = ${clientId}`,
  )
  tables.api_usage = await rows(
    tx,
    sql`select u.api_key_id, u.window_start, u.request_count from api_usage u
      join api_keys k on k.id = u.api_key_id where k.client_id = ${clientId}`,
  )
  tables.audit_events = await rows(
    tx,
    sql`select id, actor_user_id, actor_role, action, resource_type, resource_id, request_id,
      metadata, created_at from audit_events
      where resource_id = ${clientId} or metadata->>'clientId' = ${clientId}::text`,
  )
  return tables
}

/**
 * LGPD export and erasure of one client company (RF-19, BE-05.1). Owners only; every query runs in
 * `withOffice`, so another office's client answers 404.
 */
export const clientDataRoutes: FastifyPluginAsyncZod<ClientDataRoutesOptions> = (
  app,
  options,
) => {
  const { db, storage } = options
  const preHandler = options.authenticate

  // The export carries fiscal data: the request log shows the route pattern only.
  app.addHook("onRoute", (route) => {
    route.logSerializers = {
      ...route.logSerializers,
      req: (req: FastifyRequest) => `${req.method} ${route.url}`,
    }
  })

  app.get(
    "/v1/clients/:id/export",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Export all data of a client (LGPD, owners only)",
        params: idParams,
        response: { 200: exportSchema, ...authErrors, 404: problemSchema },
      },
    },
    async (request, reply) => {
      requireOwner(request)
      const clientId = request.params.id
      const result = await withOffice(db, currentOffice(request).id, async (tx) => {
        const [found] = await tx
          .select({ id: clients.id })
          .from(clients)
          .where(eq(clients.id, clientId))
        if (found === undefined) return undefined
        const files = await tx
          .select()
          .from(dashboardUploads)
          .where(eq(dashboardUploads.clientId, clientId))
        return { tables: await collect(tx, clientId), files }
      })
      if (result === undefined) throw httpError(404, "Client not found.")
      reply.header("cache-control", "no-store")
      reply.header("content-disposition", `attachment; filename="cliente-${clientId}.json"`)
      return {
        formatVersion: 1 as const,
        exportedAt: new Date().toISOString(),
        clientId,
        tables: result.tables,
        files: result.files.map((f) => ({
          uploadId: f.id,
          originalFilename: f.originalFilename,
          sizeBytes: f.sizeBytes,
          createdAt: f.createdAt.toISOString(),
          retainUntil: f.retainUntil.toISOString(),
        })),
      }
    },
  )

  app.post(
    "/v1/clients/:id/erasure",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Delete a client with all its data and files (LGPD, owners only)",
        params: idParams,
        body: z.strictObject({
          /** The client's CNPJ, typed again by the owner as confirmation. */
          confirmCnpj: z.string().trim().min(1).max(32),
        }),
        response: {
          200: z.object({ clientId: z.uuid(), storageObjects: z.number().int() }),
          ...authErrors,
          404: problemSchema,
          422: problemSchema,
          503: problemSchema,
        },
      },
    },
    async (request) => {
      requireOwner(request)
      const officeId = currentOffice(request).id
      const clientId = request.params.id
      const found = await withOffice(db, officeId, async (tx) => {
        const [client] = await tx
          .select({ cnpj: clients.cnpj })
          .from(clients)
          .where(eq(clients.id, clientId))
        if (client === undefined) return undefined
        const uploads = await tx
          .select({ path: dashboardUploads.storagePath })
          .from(dashboardUploads)
          .where(eq(dashboardUploads.clientId, clientId))
        return { cnpj: client.cnpj, paths: uploads.map((u) => u.path) }
      })
      if (found === undefined) throw httpError(404, "Client not found.")
      if (normalizeCnpj(request.body.confirmCnpj) !== found.cnpj.trim()) {
        throw httpError(422, "The confirmation does not match the client's CNPJ.")
      }
      // Files first: if Storage fails nothing is deleted and the request can be retried.
      try {
        await storage.remove(officeBucket(officeId), found.paths)
      } catch (error) {
        if (!(error instanceof BucketMissingError)) throw error
      }
      // Every other row cascades from `clients` (docs/data-map.md). The audit event belongs to
      // the office, so it survives; it holds no name, CNPJ or file name.
      const deleted = await withOffice(db, officeId, async (tx) => {
        const [row] = await tx
          .delete(clients)
          .where(eq(clients.id, clientId))
          .returning({ id: clients.id })
        if (row === undefined) return false
        await recordAudit(tx, {
          action: "client.deleted",
          resourceId: row.id,
          metadata: { erasure: true, storageObjects: found.paths.length },
          ...auditContext(request),
        })
        return true
      })
      if (!deleted) throw httpError(404, "Client not found.")
      return { clientId, storageObjects: found.paths.length }
    },
  )

  return Promise.resolve()
}
