import { sql } from "drizzle-orm"
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { type Db, withOffice } from "../db/client.js"
import { problem, sendProblem } from "../problem.js"
import { type ApiKeyAuthOptions, currentApiKey } from "./plugin.js"

/**
 * Requests accepted per one-minute window (RF-14). Provisional values from configuration until the
 * plans are priced (Q-02); BE-04.2 will pick them per plan.
 */
export interface ApiRateLimits {
  perKeyPerMinute: number
  perOfficePerMinute: number
}

const officeRowSchema = z.object({
  used: z.coerce.number().int(),
  retry_after: z.coerce.number().int(),
})

/**
 * `onAuthenticated` hook of the API key plugin: a fixed one-minute window counted in Postgres
 * (`api_usage`), so every API instance shares it. The office total is checked first, then the key's
 * counter is incremented only while it is under its limit; a rejected request is never metered.
 * Concurrent requests may overshoot the office limit by a few, never the key limit.
 */
export function apiRateLimiter(
  db: Db,
  limits: ApiRateLimits,
): NonNullable<ApiKeyAuthOptions["onAuthenticated"]> {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const { keyId, officeId } = currentApiKey(request)
    const outcome = await withOffice(db, officeId, async (tx) => {
      // now() is the transaction start, so both statements see the same window.
      const office = await tx.execute<Record<string, unknown>>(sql`
        select coalesce(sum(request_count), 0) as used,
          greatest(1, ceil(60 - extract(epoch from now() - date_trunc('minute', now())))) as retry_after
        from api_usage
        where office_id = ${officeId} and window_start = date_trunc('minute', now())`)
      const { used, retry_after: retryAfter } = officeRowSchema.parse(office.rows[0])
      if (used >= limits.perOfficePerMinute) return { limited: "office" as const, retryAfter }
      const counted = await tx.execute(sql`
        insert into api_usage (office_id, api_key_id, window_start, request_count)
        values (${officeId}, ${keyId}, date_trunc('minute', now()), 1)
        on conflict (api_key_id, window_start) do update
          set request_count = api_usage.request_count + 1
          where api_usage.request_count < ${limits.perKeyPerMinute}
        returning request_count`)
      if (counted.rows.length === 0) return { limited: "key" as const, retryAfter }
      return { limited: undefined, retryAfter }
    })
    if (outcome.limited === undefined) return undefined
    reply.header("retry-after", String(outcome.retryAfter))
    return sendProblem(
      reply,
      problem(request, 429, {
        code: outcome.limited === "key" ? "RATE_LIMIT_KEY" : "RATE_LIMIT_OFFICE",
        detail:
          outcome.limited === "key"
            ? `The API key exceeded ${limits.perKeyPerMinute} requests per minute.`
            : `The office exceeded ${limits.perOfficePerMinute} requests per minute.`,
      }),
    )
  }
}
