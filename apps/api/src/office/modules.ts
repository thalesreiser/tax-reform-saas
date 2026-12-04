import { sql } from "drizzle-orm"
import type { FastifyReply, FastifyRequest } from "fastify"
import { currentOffice } from "../auth/plugin.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { OFFICE_MODULES, type OfficeModule, officeModules } from "../db/schema.js"
import { problem, sendProblem } from "../problem.js"

/**
 * Provisional fair-use limit of end clients with an add-on active per office (ADR 013). Only
 * reported here; billing above it is PNL-04.1.
 */
export const MODULE_CLIENT_LIMIT = 100

export const MODULE_NOT_ENABLED = "MODULE_NOT_ENABLED"

/** Modules enabled for the office bound to the transaction (read through row-level security). */
export async function enabledModules(tx: OfficeTx): Promise<OfficeModule[]> {
  const rows = await tx.select({ module: officeModules.module }).from(officeModules)
  const enabled = new Set(rows.map((r) => r.module))
  return OFFICE_MODULES.filter((m) => enabled.has(m))
}

/**
 * End clients with the add-on in use: clients with a dashboard data source (a column mapping).
 * The reports module reads the same sources (ADR 013), so both modules share this count.
 */
export async function activeModuleClients(tx: OfficeTx): Promise<number> {
  const result = await tx.execute(
    sql`select count(distinct client_id)::int as n from dashboard_client_mappings`,
  )
  const [row] = result.rows as { n: number }[]
  return row?.n ?? 0
}

/**
 * preHandler that answers 403 `MODULE_NOT_ENABLED` when the request's office lacks the module
 * (RF-25). Runs after `requireOffice`; place it last in the route's preHandler list.
 */
export function requireModule(db: Db, module: OfficeModule) {
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | undefined> => {
    const officeId = currentOffice(request).id
    const modules = await withOffice(db, officeId, enabledModules)
    if (modules.includes(module)) return undefined
    return sendProblem(
      reply,
      problem(request, 403, {
        code: MODULE_NOT_ENABLED,
        detail: `The ${module} module is not enabled for this office.`,
      }),
    )
  }
}
