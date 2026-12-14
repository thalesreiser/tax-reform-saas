import { and, count, eq, gt, isNull } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import {
  connectorTokenPrefix,
  hashPairingCode,
  isConnectorVersion,
  issueConnectorToken,
  issuePairingCode,
  meetsMinimumVersion,
  normalizePairingCode,
} from "../connector/token.js"
import { type Db, type OfficeTx, withOffice, withRedeemedPairingCode } from "../db/client.js"
import { connectorPairingCodes, connectorTokens } from "../db/schema.js"
import { problemSchema } from "../problem.js"
import { requireOwner } from "./office-settings.js"
import type { Authenticate } from "./reference.js"

export interface ConnectorTokenRoutesOptions {
  db: Db
  authenticate: Authenticate[]
  /** API_KEY_PEPPER (shared with API keys); the routes answer 503 when unset. */
  pepper: string | undefined
  /** CONNECTOR_MIN_VERSION: older connectors cannot pair (426). */
  minimumVersion: string
}

/** Lifetime of a pairing code (decision pending on the card, DOM-03.1). */
export const PAIRING_CODE_MINUTES = 10
/** Lifetime of a connector token (decision pending on the card, DOM-03.1). */
export const CONNECTOR_TOKEN_DAYS = 365
/** Active tokens an office may hold at once (one per machine running the connector). */
export const MAX_ACTIVE_TOKENS_PER_OFFICE = 5
/** Pairing attempts accepted per IP address and minute. */
export const PAIR_ATTEMPTS_PER_MINUTE = 10
const DAY_MS = 24 * 60 * 60 * 1000

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })
const errors = {
  400: problemSchema,
  401: problemSchema,
  403: problemSchema,
  404: problemSchema,
  503: problemSchema,
}
const tokenParams = z.object({ id: z.uuid() })
const versionSchema = z.string().max(20).refine(isConnectorVersion, "Must be MAJOR.MINOR.PATCH.")

export const connectorTokenSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Non-secret start of the token, e.g. `trsc_0123456789ab`, to tell tokens apart. */
  prefix: z.string(),
  connectorVersion: z.string(),
  status: z.enum(["active", "revoked", "expired"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  rotatedFromId: z.uuid().nullable(),
})
/** Returned once: the only time the code is ever sent. */
const pairingCodeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  expiresAt: z.iso.datetime(),
  replacesTokenId: z.uuid().nullable(),
})

type Row = typeof connectorTokens.$inferSelect
const iso = (d: Date | null) => (d === null ? null : d.toISOString())

function toResponse(row: Row): z.output<typeof connectorTokenSchema> {
  return {
    id: row.id,
    name: row.name,
    prefix: connectorTokenPrefix(row.lookupId),
    connectorVersion: row.connectorVersion,
    status:
      row.revokedAt !== null
        ? "revoked"
        : row.expiresAt.getTime() <= Date.now()
          ? "expired"
          : "active",
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: iso(row.lastUsedAt),
    revokedAt: iso(row.revokedAt),
    rotatedFromId: row.rotatedFromId,
  }
}

/** The office's token, locked; 404 when absent, 409 when already revoked. */
async function lockActiveToken(tx: OfficeTx, tokenId: string): Promise<Row> {
  const [row] = await tx
    .select()
    .from(connectorTokens)
    .where(eq(connectorTokens.id, tokenId))
    .for("update")
  if (row === undefined) throw httpError(404, "Connector token not found.")
  if (row.revokedAt !== null) throw httpError(409, "The connector token is already revoked.")
  return row
}

/**
 * Tokens of the Domínio local connector (ADR 014, DOM-03.1). The office owner creates a
 * short-lived, single-use pairing code in the web app; the connector exchanges it, with its
 * version, for a token. Only HMACs of codes and tokens are stored. Rotation is a pairing code
 * bound to the old token: the exchange issues the new token and revokes the old one at once, so
 * the old token keeps working until the connector has its replacement. Every change is audited
 * without the secret.
 */
export const connectorTokenRoutes: FastifyPluginAsyncZod<ConnectorTokenRoutesOptions> = (
  app,
  options,
) => {
  const { db, pepper, minimumVersion } = options
  const preHandler = options.authenticate
  const requirePepper = (): string => {
    if (pepper === undefined) throw httpError(503, "Connector tokens are not configured.")
    return pepper
  }

  /** Active (not revoked, not expired) tokens of the office of the transaction. */
  async function activeTokens(tx: OfficeTx): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(connectorTokens)
      .where(and(isNull(connectorTokens.revokedAt), gt(connectorTokens.expiresAt, new Date())))
    return row?.n ?? 0
  }

  async function createCode(
    tx: OfficeTx,
    office: { id: string; userId: string },
    name: string,
    replacesTokenId: string | null,
  ): Promise<z.output<typeof pairingCodeSchema>> {
    const issued = issuePairingCode(requirePepper())
    const [row] = await tx
      .insert(connectorPairingCodes)
      .values({
        officeId: office.id,
        name,
        codeHash: issued.codeHash,
        replacesTokenId,
        createdBy: office.userId,
        expiresAt: new Date(Date.now() + PAIRING_CODE_MINUTES * 60_000),
      })
      .returning()
    if (row === undefined) throw new Error("Pairing code was not created.")
    return {
      id: row.id,
      code: issued.code,
      expiresAt: row.expiresAt.toISOString(),
      replacesTokenId,
    }
  }

  app.get(
    "/v1/office/connector-tokens",
    {
      preHandler,
      schema: {
        tags: ["office"],
        summary: "Domínio connector tokens of the office (without the secrets)",
        response: { 200: z.object({ items: z.array(connectorTokenSchema) }), ...errors },
      },
    },
    async (request) => {
      requireOwner(request)
      const rows = await withOffice(db, currentOffice(request).id, (tx) =>
        tx.select().from(connectorTokens).orderBy(connectorTokens.createdAt),
      )
      return { items: rows.map(toResponse) }
    },
  )

  app.post(
    "/v1/office/connector-tokens/pairing-codes",
    {
      preHandler,
      schema: {
        tags: ["office"],
        summary: "Create a single-use pairing code for a new connector; shown only here",
        body: z.strictObject({ name: z.string().trim().min(1).max(100) }),
        response: { 201: pairingCodeSchema, ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      requireOwner(request)
      requirePepper()
      const office = currentOffice(request)
      const created = await withOffice(db, office.id, async (tx) => {
        if ((await activeTokens(tx)) >= MAX_ACTIVE_TOKENS_PER_OFFICE) {
          throw httpError(
            409,
            `An office may hold at most ${MAX_ACTIVE_TOKENS_PER_OFFICE} active connector tokens.`,
          )
        }
        const code = await createCode(tx, office, request.body.name, null)
        await recordAudit(tx, {
          action: "connector.pairing_code_created",
          resourceId: code.id,
          metadata: { expiresInMinutes: PAIRING_CODE_MINUTES },
          ...auditContext(request),
        })
        return code
      })
      return reply.code(201).header("cache-control", "no-store").send(created)
    },
  )

  app.post(
    "/v1/office/connector-tokens/:id/rotate",
    {
      preHandler,
      schema: {
        tags: ["office"],
        summary:
          "Create a pairing code that replaces this token; the old token is revoked when the " +
          "connector exchanges the code",
        params: tokenParams,
        response: { 201: pairingCodeSchema, ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      requireOwner(request)
      requirePepper()
      const office = currentOffice(request)
      const created = await withOffice(db, office.id, async (tx) => {
        const old = await lockActiveToken(tx, request.params.id)
        const code = await createCode(tx, office, old.name, old.id)
        await recordAudit(tx, {
          action: "connector.pairing_code_created",
          resourceId: code.id,
          metadata: { replacesTokenId: old.id, expiresInMinutes: PAIRING_CODE_MINUTES },
          ...auditContext(request),
        })
        return code
      })
      return reply.code(201).header("cache-control", "no-store").send(created)
    },
  )

  app.delete(
    "/v1/office/connector-tokens/:id",
    {
      preHandler,
      schema: {
        tags: ["office"],
        summary: "Revoke a connector token; it stops working at once and cannot be restored",
        params: tokenParams,
        response: { 204: z.null(), ...errors, 409: problemSchema },
      },
    },
    async (request, reply) => {
      requireOwner(request)
      const office = currentOffice(request)
      await withOffice(db, office.id, async (tx) => {
        const row = await lockActiveToken(tx, request.params.id)
        await tx
          .update(connectorTokens)
          .set({ revokedAt: new Date(), revokedBy: office.userId })
          .where(eq(connectorTokens.id, row.id))
        await recordAudit(tx, {
          action: "connector.token_revoked",
          resourceId: row.id,
          metadata: {},
          ...auditContext(request),
        })
      })
      return reply.code(204).send(null)
    },
  )

  app.get(
    "/v1/connector/version",
    {
      schema: {
        tags: ["connector"],
        summary: "Minimum connector version the API accepts",
        response: { 200: z.object({ minimumVersion: z.string() }) },
      },
    },
    () => ({ minimumVersion }),
  )

  app.post(
    "/v1/connector/pair",
    {
      config: { rateLimit: { max: PAIR_ATTEMPTS_PER_MINUTE, timeWindow: "1 minute" } },
      schema: {
        tags: ["connector"],
        summary: "Exchange a pairing code for a connector token; the token is shown only here",
        body: z.strictObject({ code: z.string().max(32), connectorVersion: versionSchema }),
        response: {
          201: z.object({ tokenId: z.uuid(), token: z.string(), expiresAt: z.iso.datetime() }),
          400: problemSchema,
          404: problemSchema,
          409: problemSchema,
          426: problemSchema,
          429: problemSchema,
          503: problemSchema,
        },
      },
    },
    async (request, reply) => {
      const secret = requirePepper()
      const { code, connectorVersion } = request.body
      if (!meetsMinimumVersion(connectorVersion, minimumVersion)) {
        throw httpError(426, `Connector version ${minimumVersion} or later is required.`)
      }
      const normalized = normalizePairingCode(code)
      const notFound = "Pairing code not found, already used or expired."
      if (normalized === undefined) throw httpError(404, notFound)
      const context = { actor: null, requestId: request.id }
      const paired = await withRedeemedPairingCode(
        db,
        hashPairingCode(secret, normalized),
        async (tx, redeemed) => {
          // A failure below rolls back the redemption too, so the code can be tried again.
          if (redeemed.replaces_token_id !== null) {
            const old = await lockActiveToken(tx, redeemed.replaces_token_id)
            await tx
              .update(connectorTokens)
              .set({ revokedAt: new Date() })
              .where(eq(connectorTokens.id, old.id))
          } else if ((await activeTokens(tx)) >= MAX_ACTIVE_TOKENS_PER_OFFICE) {
            throw httpError(409, "The office already holds the maximum of active tokens.")
          }
          const issued = issueConnectorToken(secret)
          const [row] = await tx
            .insert(connectorTokens)
            .values({
              officeId: redeemed.office_id,
              name: redeemed.name,
              lookupId: issued.lookupId,
              secretHash: issued.secretHash,
              connectorVersion,
              expiresAt: new Date(Date.now() + CONNECTOR_TOKEN_DAYS * DAY_MS),
              rotatedFromId: redeemed.replaces_token_id,
            })
            .returning()
          if (row === undefined) throw new Error("Connector token was not created.")
          if (redeemed.replaces_token_id === null) {
            await recordAudit(tx, {
              action: "connector.token_paired",
              resourceId: row.id,
              metadata: { pairingCodeId: redeemed.id },
              ...context,
            })
          } else {
            await recordAudit(tx, {
              action: "connector.token_rotated",
              resourceId: row.id,
              metadata: { pairingCodeId: redeemed.id, replacedTokenId: redeemed.replaces_token_id },
              ...context,
            })
          }
          return { tokenId: row.id, token: issued.token, expiresAt: row.expiresAt.toISOString() }
        },
      )
      if (paired === undefined) throw httpError(404, notFound)
      return reply.code(201).header("cache-control", "no-store").send(paired)
    },
  )

  return Promise.resolve()
}
