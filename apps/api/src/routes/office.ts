import { eq } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { currentOffice } from "../auth/plugin.js"
import { OFFICE_ROLES } from "../auth/roles.js"
import { type Db, withOffice } from "../db/client.js"
import { OFFICE_MODULES, offices } from "../db/schema.js"
import { MODULE_CLIENT_LIMIT, activeModuleClients, enabledModules } from "../office/modules.js"
import { problemSchema } from "../problem.js"

export const officeResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(OFFICE_ROLES),
  /** Add-on modules enabled for the office (RF-25, ADR 013). */
  modules: z.array(z.enum(OFFICE_MODULES)),
  /**
   * End clients with an add-on in use against the provisional fair-use limit (ADR 013). Reported
   * only: nothing is blocked above the limit (billing is PNL-04.1).
   */
  moduleUsage: z.object({ activeClients: z.number().int(), limit: z.number().int() }),
})

/** The active office of the session and the user's role in it (RF-01). */
export const officeRoutes: FastifyPluginAsyncZod<{ db: Db }> = (app, { db }) => {
  app.get(
    "/office",
    {
      preHandler: app.requireOffice,
      schema: {
        tags: ["office"],
        summary: "Active office of the session",
        response: { 200: officeResponseSchema, 401: problemSchema, 403: problemSchema },
      },
    },
    async (request) => {
      const office = currentOffice(request)
      // Read through row-level security: only the active office is visible.
      const result = await withOffice(db, office.id, async (tx) => {
        const [row] = await tx
          .select({ id: offices.id, name: offices.name })
          .from(offices)
          .where(eq(offices.id, office.id))
        if (row === undefined) return undefined
        return {
          row,
          modules: await enabledModules(tx),
          activeClients: await activeModuleClients(tx),
        }
      })
      if (result === undefined) {
        throw Object.assign(new Error("No access to this office."), { statusCode: 403 })
      }
      return {
        ...result.row,
        role: office.role,
        modules: result.modules,
        moduleUsage: { activeClients: result.activeClients, limit: MODULE_CLIENT_LIMIT },
      }
    },
  )
  return Promise.resolve()
}
