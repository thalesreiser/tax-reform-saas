import { dashboardMappingSchema } from "@trs/shared-types"
import { eq } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { clients, dashboardClientMappings } from "../db/schema.js"
import { problemSchema } from "../problem.js"
import { etag, ifMatchVersion } from "./fiscal-profile.js"
import type { Authenticate } from "./reference.js"

export interface DashboardMappingRoutesOptions {
  db: Db
  authenticate: Authenticate[]
}

const idParams = z.object({ id: z.uuid() })
const authErrors = { 400: problemSchema, 401: problemSchema, 403: problemSchema }
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

export const dashboardMappingResponseSchema = z.object({
  clientId: z.uuid(),
  /** 0 while the client has no stored mapping (`config` is then null). */
  version: z.number().int(),
  config: dashboardMappingSchema.nullable(),
  updatedAt: z.iso.datetime().nullable(),
})
type MappingResponse = z.output<typeof dashboardMappingResponseSchema>

async function load(tx: OfficeTx, clientId: string, lock = false): Promise<MappingResponse> {
  const [client] = await tx.select().from(clients).where(eq(clients.id, clientId))
  if (client === undefined) throw httpError(404, "Client not found.")
  const query = tx
    .select()
    .from(dashboardClientMappings)
    .where(eq(dashboardClientMappings.clientId, clientId))
  const [row] = lock ? await query.for("update") : await query
  if (row === undefined) return { clientId, version: 0, config: null, updatedAt: null }
  return {
    clientId,
    version: row.version,
    // Stored rows passed the same schema on write.
    config: dashboardMappingSchema.parse(row.config),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * Column mapping of a client's dashboard source (PNL-02.1). Owners and accountants have the same
 * access, as for the fiscal profile. PUT replaces the whole mapping with optimistic concurrency
 * (ETag = version, If-Match required: 428 without it, 412 on a stale version). Each save is
 * audited as `client.dashboard_mapping_updated` with the new version only.
 */
export const dashboardMappingRoutes: FastifyPluginAsyncZod<DashboardMappingRoutesOptions> = (
  app,
  options,
) => {
  const { db } = options
  const preHandler = options.authenticate

  app.get(
    "/v1/clients/:id/dashboard-mapping",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Column mapping of the client's dashboard source (version 0 when none is stored)",
        params: idParams,
        response: { 200: dashboardMappingResponseSchema, ...authErrors, 404: problemSchema },
      },
    },
    async (request, reply) => {
      const mapping = await withOffice(db, currentOffice(request).id, (tx) =>
        load(tx, request.params.id),
      )
      return reply.header("etag", etag(mapping.version)).send(mapping)
    },
  )

  app.put(
    "/v1/clients/:id/dashboard-mapping",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Create or replace the column mapping (If-Match: the version from GET)",
        params: idParams,
        body: dashboardMappingSchema,
        response: {
          200: dashboardMappingResponseSchema,
          ...authErrors,
          404: problemSchema,
          412: problemSchema,
          428: problemSchema,
        },
      },
    },
    async (request, reply) => {
      const expected = ifMatchVersion(request)
      if (expected === undefined) {
        throw httpError(428, "Send If-Match with the version from GET (0 for a new mapping).")
      }
      const office = currentOffice(request)
      const clientId = request.params.id
      const mapping = await withOffice(db, office.id, async (tx) => {
        const before = await load(tx, clientId, true)
        if (before.version !== expected) {
          throw httpError(412, "The mapping changed since it was read. Reload and try again.")
        }
        const values = {
          config: request.body,
          version: before.version + 1,
          updatedBy: office.userId,
          updatedAt: new Date(),
        }
        if (before.version === 0) {
          await tx
            .insert(dashboardClientMappings)
            .values({ ...values, clientId, officeId: office.id })
        } else {
          await tx
            .update(dashboardClientMappings)
            .set(values)
            .where(eq(dashboardClientMappings.clientId, clientId))
        }
        await recordAudit(tx, {
          action: "client.dashboard_mapping_updated",
          resourceId: clientId,
          metadata: { version: values.version },
          ...auditContext(request),
        })
        return load(tx, clientId)
      })
      return reply.header("etag", etag(mapping.version)).send(mapping)
    },
  )

  return Promise.resolve()
}
