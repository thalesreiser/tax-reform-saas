import { and, eq } from "drizzle-orm"
import type { FastifyRequest } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { bearerToken, keyPrefix, parseKey } from "../api-keys/key.js"
import { currentApiKey } from "../api-keys/plugin.js"
import { type Db, withOffice } from "../db/client.js"
import { API_KEY_SCOPES, clients } from "../db/schema.js"
import { problem, problemSchema, sendProblem } from "../problem.js"
import type { Authenticate } from "./calculations.js"

/*
 * BE-03.9: GET /v1/me, the key and the client company behind it, so an integration (the browser
 * extension, EXT-01.2) can show who it is connected as. Any valid key may call it (no scope).
 *
 * Privacy (decision pending Thales): only the display name and a masked CNPJ leave the API; the
 * office, ids, fiscal profile and full CNPJ do not. Whoever holds the key already acts as the client.
 */

export interface MeClient {
  legalName: string
  tradeName: string | null
  cnpj: string
}

export interface MeOptions {
  /** `app.requireApiKey()` without a scope; BE-03.2 rate limits in its `onAuthenticated`. */
  authenticate: Authenticate[]
  loadClient: (officeId: string, clientId: string) => Promise<MeClient | null>
}

/** `12.***.***\/****-90`: first two and last two characters of the 14-character CNPJ. */
export function maskCnpj(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.***.***/****-${cnpj.slice(12, 14)}`
}

export const meResponse = z.object({
  key: z.object({
    prefix: z.string().describe("Public, non-secret part of the key, e.g. trs_live_0123456789ab"),
    environment: z.enum(["test", "live"]),
    scopes: z.array(z.enum(API_KEY_SCOPES)),
  }),
  client: z.object({
    name: z.string().describe("Trade name, or the legal name when there is none"),
    cnpjMasked: z.string().describe("CNPJ with all but the first and last two characters hidden"),
  }),
})

export function clientLoader(db: Db): MeOptions["loadClient"] {
  return async (officeId, clientId) => {
    const [row] = await withOffice(db, officeId, (tx) =>
      tx
        .select({ legalName: clients.legalName, tradeName: clients.tradeName, cnpj: clients.cnpj })
        .from(clients)
        .where(and(eq(clients.id, clientId), eq(clients.officeId, officeId))),
    )
    return row ?? null
  }
}

/** GET /v1/me (BE-03.9). */
export const meRoutes: FastifyPluginAsyncZod<MeOptions> = (app, options) => {
  app.get(
    "/",
    {
      preHandler: options.authenticate,
      schema: {
        tags: ["me"],
        summary: "The API key and the client company it belongs to",
        description:
          "Any valid key may call it, whatever its scopes. Errors: 401 missing or invalid key, " +
          "429 rate limit (see the `Retry-After` header).",
        security: [{ apiKey: [] }],
        response: {
          200: meResponse,
          401: problemSchema,
          404: problemSchema,
          429: problemSchema,
          503: problemSchema,
        },
      },
    },
    async (request: FastifyRequest, reply) => {
      const key = currentApiKey(request)
      const parsed = parseKey(bearerToken(request.headers.authorization) ?? "")
      const client = await options.loadClient(key.officeId, key.clientId)
      if (parsed === undefined || client === null) {
        return sendProblem(reply, problem(request, 404, { detail: "The client was not found." }))
      }
      return reply.code(200).send({
        key: {
          prefix: keyPrefix(parsed.environment, parsed.lookupId),
          environment: parsed.environment,
          scopes: [...key.scopes],
        },
        client: { name: client.tradeName ?? client.legalName, cnpjMasked: maskCnpj(client.cnpj) },
      })
    },
  )
  return Promise.resolve()
}
