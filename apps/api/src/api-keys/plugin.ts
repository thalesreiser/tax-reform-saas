import { and, eq, isNull, lt, or, sql } from "drizzle-orm"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { type Db, findApiKeyByLookupId, withOffice } from "../db/client.js"
import { type ApiKeyEnvironment, type ApiKeyScope, apiKeys } from "../db/schema.js"
import { problem, sendProblem } from "../problem.js"
import { bearerToken, hashKey, hashesMatch, parseKey } from "./key.js"

/** The client company of the request, resolved from its API key by `app.requireApiKey()`. */
export interface ApiKeyContext {
  keyId: string
  officeId: string
  clientId: string
  scopes: readonly ApiKeyScope[]
}

type PreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<FastifyReply | undefined>

declare module "fastify" {
  interface FastifyInstance {
    /**
     * preHandler for the public API: 401 without a valid, active key, 403 without `scope`. Routes
     * then call `withOffice(db, currentApiKey(request).officeId, …)` and scope reads to the client.
     * Without `scope`, any valid key passes (GET /v1/me).
     */
    requireApiKey: (scope?: ApiKeyScope) => PreHandler
  }
  interface FastifyRequest {
    apiKey: ApiKeyContext | null
  }
}

export interface ApiKeyAuthOptions {
  db: Db
  /** API_KEY_PEPPER; every authenticated route answers 503 when unset. */
  pepper: string | undefined
  environment: ApiKeyEnvironment
  /**
   * Runs after the key is accepted and before the route (BE-03.2: rate limit and usage metering
   * per office and per key). Return the reply to stop the request, e.g. with a 429.
   */
  onAuthenticated?: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<FastifyReply | undefined>
}

/** `last_used_at` is written at most once per key in this window, so a busy key costs no writes. */
export const LAST_USED_RESOLUTION_SECONDS = 60

/** Compared against when the lookup id is unknown, so both paths compute and compare one HMAC. */
const NO_KEY_HASH = "0".repeat(64)

function unauthorized(request: FastifyRequest, reply: FastifyReply, code: string, detail: string) {
  reply.header("www-authenticate", 'Bearer realm="api"')
  return sendProblem(reply, problem(request, 401, { code, detail }))
}

export function registerApiKeyAuth(app: FastifyInstance, options: ApiKeyAuthOptions): void {
  const { db, pepper, environment } = options
  app.decorateRequest("apiKey", null)

  const touch = (keyId: string, officeId: string) =>
    withOffice(db, officeId, (tx) =>
      tx
        .update(apiKeys)
        .set({ lastUsedAt: sql`now()` })
        .where(
          and(
            eq(apiKeys.id, keyId),
            or(
              isNull(apiKeys.lastUsedAt),
              lt(
                apiKeys.lastUsedAt,
                sql`now() - make_interval(secs => ${LAST_USED_RESOLUTION_SECONDS})`,
              ),
            ),
          ),
        ),
    )

  app.decorate("requireApiKey", (scope?: ApiKeyScope): PreHandler => {
    return async (request, reply) => {
      if (pepper === undefined) {
        return sendProblem(reply, problem(request, 503, { detail: "API keys are not configured." }))
      }
      const token = bearerToken(request.headers.authorization)
      if (token === undefined) {
        return unauthorized(request, reply, "API_KEY_MISSING", "Send Authorization: Bearer <key>.")
      }
      const parsed = parseKey(token)
      const row =
        parsed === undefined || parsed.environment !== environment
          ? undefined
          : await findApiKeyByLookupId(db, parsed.lookupId)
      const matches = hashesMatch(row?.secret_hash ?? NO_KEY_HASH, hashKey(pepper, token))
      if (row === undefined || !matches) {
        return unauthorized(request, reply, "API_KEY_INVALID", "The API key is not valid.")
      }
      if (row.revoked_at !== null) {
        return unauthorized(request, reply, "API_KEY_REVOKED", "The API key was revoked.")
      }
      if (row.expires_at !== null && row.expires_at.getTime() <= Date.now()) {
        return unauthorized(request, reply, "API_KEY_EXPIRED", "The API key has expired.")
      }
      const scopes = row.scopes as ApiKeyScope[]
      if (scope !== undefined && !scopes.includes(scope)) {
        return sendProblem(
          reply,
          problem(request, 403, {
            code: "API_KEY_SCOPE",
            detail: `The API key lacks the ${scope} scope.`,
          }),
        )
      }
      request.apiKey = {
        keyId: row.id,
        officeId: row.office_id,
        clientId: row.client_id,
        scopes,
      }
      // Usage stamp only: a failure is logged and never fails the request.
      await touch(row.id, row.office_id).catch((err: unknown) => {
        request.log.warn({ err }, "api key last_used_at not updated")
      })
      return options.onAuthenticated === undefined
        ? undefined
        : options.onAuthenticated(request, reply)
    }
  })
}

/** The key resolved by `app.requireApiKey()`. */
export function currentApiKey(request: FastifyRequest): ApiKeyContext {
  if (request.apiKey === null) throw new Error("Route is missing the requireApiKey preHandler.")
  return request.apiKey
}
