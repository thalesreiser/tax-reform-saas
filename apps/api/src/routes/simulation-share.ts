import { createHash, randomBytes } from "node:crypto"
import { and, count, eq, gt, isNull } from "drizzle-orm"
import type { FastifyRequest } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import { type Db, type OfficeTx, findSharedSimulation, withOffice } from "../db/client.js"
import { SIMULATION_SCENARIOS, simulationShareLinks, simulations } from "../db/schema.js"
import { problemSchema } from "../problem.js"
import type { Authenticate } from "./reference.js"

export interface SimulationShareRoutesOptions {
  db: Db
  authenticate: Authenticate[]
}

/** Default and maximum lifetime of a link, in days (decision pending on the card, BE-02.6). */
export const DEFAULT_LINK_DAYS = 7
export const MAX_LINK_DAYS = 30
/** Active links a simulation may have at once. */
export const MAX_ACTIVE_LINKS_PER_SIMULATION = 10
/** Public reads accepted per IP address and minute. */
export const PUBLIC_READS_PER_MINUTE = 30
const DAY_MS = 24 * 60 * 60 * 1000
/** 32 random bytes in base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/**
 * SHA-256 of the token, hex: the only form stored. The token carries 256 random bits, so neither a
 * slow hash nor a pepper adds anything against guessing, and lookup by hash is constant-time
 * enough (an attacker cannot choose hashes).
 */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex")
}

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })
const params = z.object({ id: z.uuid(), simulationId: z.uuid() })
const errors = { 400: problemSchema, 401: problemSchema, 403: problemSchema, 404: problemSchema }

const linkSchema = z.object({
  id: z.uuid(),
  simulationId: z.uuid(),
  status: z.enum(["active", "revoked", "expired"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
})
/** Returned once, on creation: the only time the token is ever sent. */
const createdLinkSchema = linkSchema.extend({ token: z.string() })

/** What the business owner sees: the stored result, without office, client or profile data. */
const sharedSchema = z.object({
  label: z.string().nullable(),
  scenarios: z.array(z.enum(SIMULATION_SCENARIOS)),
  fromYear: z.number().int(),
  toYear: z.number().int(),
  result: z.record(z.string(), z.unknown()),
  engineTags: z.array(z.string()),
  ruleVersions: z.array(z.string()),
  provisional: z.boolean(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
})
type Row = typeof simulationShareLinks.$inferSelect
const toResponse = (row: Row): z.output<typeof linkSchema> => ({
  id: row.id,
  simulationId: row.simulationId,
  status:
    row.revokedAt !== null
      ? "revoked"
      : row.expiresAt.getTime() <= Date.now()
        ? "expired"
        : "active",
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
})

/** The client's simulation in the office of the transaction; 404 otherwise (forced RLS). */
async function requireSimulation(tx: OfficeTx, clientId: string, simulationId: string) {
  const [row] = await tx
    .select({ id: simulations.id, status: simulations.status })
    .from(simulations)
    .where(and(eq(simulations.id, simulationId), eq(simulations.clientId, clientId)))
  if (row === undefined) throw httpError(404, "Simulation not found.")
  return row
}

/**
 * Share links of a stored simulation (RF-09, BE-02.6): the office creates, lists and revokes them;
 * the business owner opens one without login. The token is returned once and only its SHA-256 is
 * stored. An expired, revoked or unknown token answers the same 404, without data.
 */
export const simulationShareRoutes: FastifyPluginAsyncZod<SimulationShareRoutesOptions> = (
  app,
  options,
) => {
  const { db } = options
  const preHandler = options.authenticate

  // The token is in the public URL: the request log shows the route pattern only.
  app.addHook("onRoute", (route) => {
    route.logSerializers = {
      ...route.logSerializers,
      req: (req: FastifyRequest) => `${req.method} ${route.url}`,
    }
  })

  app.get(
    "/v1/clients/:id/simulations/:simulationId/share-links",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Share links of the simulation (without the tokens)",
        params,
        response: { 200: z.object({ items: z.array(linkSchema) }), ...errors },
      },
    },
    async (request) => {
      const { id, simulationId } = request.params
      const rows = await withOffice(db, currentOffice(request).id, async (tx) => {
        await requireSimulation(tx, id, simulationId)
        return tx
          .select()
          .from(simulationShareLinks)
          .where(eq(simulationShareLinks.simulationId, simulationId))
          .orderBy(simulationShareLinks.createdAt)
      })
      return { items: rows.map(toResponse) }
    },
  )

  app.post(
    "/v1/clients/:id/simulations/:simulationId/share-links",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Create a read-only link for the business owner; the token is shown only here",
        params,
        body: z.strictObject({
          expiresInDays: z.number().int().min(1).max(MAX_LINK_DAYS).default(DEFAULT_LINK_DAYS),
        }),
        response: { 201: createdLinkSchema, ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      const office = currentOffice(request)
      const { id: clientId, simulationId } = request.params
      const { expiresInDays } = request.body
      const created = await withOffice(db, office.id, async (tx) => {
        const simulation = await requireSimulation(tx, clientId, simulationId)
        if (simulation.status !== "done") {
          throw httpError(409, "Only a finished simulation can be shared.")
        }
        const [active] = await tx
          .select({ n: count() })
          .from(simulationShareLinks)
          .where(
            and(
              eq(simulationShareLinks.simulationId, simulationId),
              isNull(simulationShareLinks.revokedAt),
              gt(simulationShareLinks.expiresAt, new Date()),
            ),
          )
        if ((active?.n ?? 0) >= MAX_ACTIVE_LINKS_PER_SIMULATION) {
          throw httpError(
            409,
            `A simulation may have at most ${MAX_ACTIVE_LINKS_PER_SIMULATION} active links.`,
          )
        }
        const token = randomBytes(32).toString("base64url")
        const [row] = await tx
          .insert(simulationShareLinks)
          .values({
            officeId: office.id,
            clientId,
            simulationId,
            tokenHash: hashShareToken(token),
            createdBy: office.userId,
            expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
          })
          .returning()
        if (row === undefined) throw new Error("Share link was not created.")
        await recordAudit(tx, {
          action: "simulation.share_link_created",
          resourceId: row.id,
          metadata: { clientId, simulationId, expiresInDays },
          ...auditContext(request),
        })
        return { ...toResponse(row), token }
      })
      return reply.code(201).header("cache-control", "no-store").send(created)
    },
  )

  app.delete(
    "/v1/clients/:id/simulations/:simulationId/share-links/:linkId",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Revoke a share link; it stops opening at once and cannot be restored",
        params: params.extend({ linkId: z.uuid() }),
        response: { 204: z.null(), ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      const office = currentOffice(request)
      const { id: clientId, simulationId, linkId } = request.params
      await withOffice(db, office.id, async (tx) => {
        const [row] = await tx
          .select()
          .from(simulationShareLinks)
          .where(
            and(
              eq(simulationShareLinks.id, linkId),
              eq(simulationShareLinks.simulationId, simulationId),
              eq(simulationShareLinks.clientId, clientId),
            ),
          )
          .for("update")
        if (row === undefined) throw httpError(404, "Share link not found.")
        if (row.revokedAt !== null) throw httpError(409, "The share link is already revoked.")
        await tx
          .update(simulationShareLinks)
          .set({ revokedAt: new Date(), revokedBy: office.userId })
          .where(eq(simulationShareLinks.id, row.id))
        await recordAudit(tx, {
          action: "simulation.share_link_revoked",
          resourceId: row.id,
          metadata: { clientId, simulationId },
          ...auditContext(request),
        })
      })
      return reply.code(204).send(null)
    },
  )

  app.get(
    "/v1/shared/simulations/:token",
    {
      config: { rateLimit: { max: PUBLIC_READS_PER_MINUTE, timeWindow: "1 minute" } },
      schema: {
        tags: ["shared"],
        summary: "The simulation behind an active share link, read-only and without login",
        params: z.object({ token: z.string().max(128) }),
        response: { 200: sharedSchema, 404: problemSchema, 429: problemSchema },
      },
    },
    async (request, reply) => {
      void reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer")
      const { token } = request.params
      if (!TOKEN_PATTERN.test(token)) throw httpError(404, "Link not found or expired.")
      // No office: the SECURITY DEFINER function returns at most one row, active links only.
      const row = await findSharedSimulation(db, hashShareToken(token))
      if (row === undefined) throw httpError(404, "Link not found or expired.")
      return {
        label: row.label,
        scenarios: row.scenarios,
        fromYear: row.from_year,
        toYear: row.to_year,
        result: row.result,
        engineTags: row.engine_tags,
        ruleVersions: row.rule_versions,
        provisional: row.provisional,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
      }
    },
  )

  return Promise.resolve()
}
