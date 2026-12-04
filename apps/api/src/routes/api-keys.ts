import { and, count, eq, gt, isNull, or } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { keyPrefix, issueKey } from "../api-keys/key.js"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { API_KEY_SCOPES, type ApiKeyEnvironment, apiKeys, clients } from "../db/schema.js"
import { problemSchema } from "../problem.js"
import type { Authenticate } from "./reference.js"

export interface ApiKeyRoutesOptions {
  db: Db
  authenticate: Authenticate[]
  /** API_KEY_PEPPER; the routes answer 503 when unset. */
  pepper: string | undefined
  environment: ApiKeyEnvironment
}

/** Active (not revoked, not expired) keys a client may hold at once. */
export const MAX_ACTIVE_KEYS_PER_CLIENT = 10
/** Default and maximum lifetime of a key, in days. */
export const DEFAULT_KEY_DAYS = 365
export const MAX_KEY_DAYS = 730
const DAY_MS = 24 * 60 * 60 * 1000

const clientParams = z.object({ id: z.uuid() })
const keyParams = z.object({ id: z.uuid(), keyId: z.uuid() })
const errors = {
  400: problemSchema,
  401: problemSchema,
  403: problemSchema,
  404: problemSchema,
  503: problemSchema,
}
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

const createBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1)
    .refine((s) => new Set(s).size === s.length, "Scopes must not repeat."),
  expiresInDays: z.number().int().min(1).max(MAX_KEY_DAYS).default(DEFAULT_KEY_DAYS),
})

export const apiKeySchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  name: z.string(),
  /** Non-secret start of the key, e.g. `trs_live_0123456789ab`, to tell keys apart. */
  prefix: z.string(),
  scopes: z.array(z.enum(API_KEY_SCOPES)),
  status: z.enum(["active", "revoked", "expired"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  rotatedFromId: z.uuid().nullable(),
})
/** Returned once, on creation and rotation: the only time the full key is ever sent. */
export const createdApiKeySchema = apiKeySchema.extend({ key: z.string() })

type Row = typeof apiKeys.$inferSelect
const iso = (d: Date | null) => (d === null ? null : d.toISOString())

function toResponse(row: Row): z.output<typeof apiKeySchema> {
  const expired = row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    prefix: keyPrefix(row.environment, row.lookupId),
    scopes: row.scopes,
    status: row.revokedAt !== null ? "revoked" : expired ? "expired" : "active",
    createdAt: row.createdAt.toISOString(),
    expiresAt: iso(row.expiresAt),
    lastUsedAt: iso(row.lastUsedAt),
    revokedAt: iso(row.revokedAt),
    rotatedFromId: row.rotatedFromId,
  }
}

async function requireClient(tx: OfficeTx, clientId: string): Promise<void> {
  const [client] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId))
  if (client === undefined) throw httpError(404, "Client not found.")
}

const activeOf = (clientId: string) =>
  and(
    eq(apiKeys.clientId, clientId),
    isNull(apiKeys.revokedAt),
    or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
  )

/**
 * API keys of a client company (RF-10, Q-08, BE-03.1), managed by its office: owners and
 * accountants alike, as for the rest of the client. The full key is returned once; only its HMAC is
 * stored. Rotation issues a new key with the same name and scopes and revokes the old one at once.
 * Revocation is permanent; revoked keys stay listed. Every change is audited without the key.
 */
export const apiKeyRoutes: FastifyPluginAsyncZod<ApiKeyRoutesOptions> = (app, options) => {
  const { db, environment, pepper } = options
  const preHandler = options.authenticate
  const requirePepper = (): string => {
    if (pepper === undefined) throw httpError(503, "API keys are not configured.")
    return pepper
  }

  /** Inserts a new key for the client of the transaction; 409 over the active-key limit. */
  async function insertKey(
    tx: OfficeTx,
    values: { clientId: string; name: string; scopes: Row["scopes"]; expiresAt: Date | null },
    officeId: string,
    userId: string,
    rotatedFromId: string | null,
  ) {
    const [active] = await tx.select({ n: count() }).from(apiKeys).where(activeOf(values.clientId))
    if ((active?.n ?? 0) >= MAX_ACTIVE_KEYS_PER_CLIENT) {
      throw httpError(409, `A client may hold at most ${MAX_ACTIVE_KEYS_PER_CLIENT} active keys.`)
    }
    const issued = issueKey(requirePepper(), environment)
    const [row] = await tx
      .insert(apiKeys)
      .values({
        ...values,
        officeId,
        environment,
        lookupId: issued.lookupId,
        secretHash: issued.secretHash,
        createdBy: userId,
        rotatedFromId,
      })
      .returning()
    if (row === undefined) throw new Error("API key was not created.")
    return { ...toResponse(row), key: issued.key }
  }

  app.get(
    "/v1/clients/:id/api-keys",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "API keys of the client (without the secrets)",
        params: clientParams,
        response: { 200: z.object({ items: z.array(apiKeySchema) }), ...errors },
      },
    },
    async (request) => {
      const rows = await withOffice(db, currentOffice(request).id, async (tx) => {
        await requireClient(tx, request.params.id)
        return tx
          .select()
          .from(apiKeys)
          .where(eq(apiKeys.clientId, request.params.id))
          .orderBy(apiKeys.createdAt)
      })
      return { items: rows.map(toResponse) }
    },
  )

  app.post(
    "/v1/clients/:id/api-keys",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Create an API key for the client; the key is shown only in this response",
        params: clientParams,
        body: createBodySchema,
        response: { 201: createdApiKeySchema, ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      requirePepper()
      const office = currentOffice(request)
      const { name, scopes, expiresInDays } = request.body
      const created = await withOffice(db, office.id, async (tx) => {
        await requireClient(tx, request.params.id)
        const key = await insertKey(
          tx,
          {
            clientId: request.params.id,
            name,
            scopes,
            expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
          },
          office.id,
          office.userId,
          null,
        )
        await recordAudit(tx, {
          action: "api_key.created",
          resourceId: key.id,
          metadata: { clientId: key.clientId, scopes },
          ...auditContext(request),
        })
        return key
      })
      return reply.code(201).header("cache-control", "no-store").send(created)
    },
  )

  /** The client's key, locked; 404 when absent, 409 when already revoked. */
  async function lockActiveKey(tx: OfficeTx, clientId: string, keyId: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.clientId, clientId)))
      .for("update")
    if (row === undefined) throw httpError(404, "API key not found.")
    if (row.revokedAt !== null) throw httpError(409, "The API key is already revoked.")
    return row
  }

  app.post(
    "/v1/clients/:id/api-keys/:keyId/rotate",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Replace a key: a new key with the same name and scopes; the old one is revoked",
        params: keyParams,
        response: { 201: createdApiKeySchema, ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      requirePepper()
      const office = currentOffice(request)
      const { id: clientId, keyId } = request.params
      const created = await withOffice(db, office.id, async (tx) => {
        const old = await lockActiveKey(tx, clientId, keyId)
        await tx
          .update(apiKeys)
          .set({ revokedAt: new Date(), revokedBy: office.userId })
          .where(eq(apiKeys.id, old.id))
        // Same lifetime as the old key had, counted from now.
        const lifetime =
          old.expiresAt === null ? null : old.expiresAt.getTime() - old.createdAt.getTime()
        const key = await insertKey(
          tx,
          {
            clientId,
            name: old.name,
            scopes: old.scopes,
            expiresAt: lifetime === null ? null : new Date(Date.now() + lifetime),
          },
          office.id,
          office.userId,
          old.id,
        )
        await recordAudit(tx, {
          action: "api_key.rotated",
          resourceId: key.id,
          metadata: { clientId, replacedKeyId: old.id },
          ...auditContext(request),
        })
        return key
      })
      return reply.code(201).header("cache-control", "no-store").send(created)
    },
  )

  app.delete(
    "/v1/clients/:id/api-keys/:keyId",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Revoke a key; it stops working at once and cannot be restored",
        params: keyParams,
        response: { 204: z.null(), ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      const office = currentOffice(request)
      const { id: clientId, keyId } = request.params
      await withOffice(db, office.id, async (tx) => {
        const row = await lockActiveKey(tx, clientId, keyId)
        await tx
          .update(apiKeys)
          .set({ revokedAt: new Date(), revokedBy: office.userId })
          .where(eq(apiKeys.id, row.id))
        await recordAudit(tx, {
          action: "api_key.revoked",
          resourceId: row.id,
          metadata: { clientId },
          ...auditContext(request),
        })
      })
      return reply.code(204).send(null)
    },
  )

  return Promise.resolve()
}
