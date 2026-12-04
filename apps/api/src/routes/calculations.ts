import { performance } from "node:perf_hooks"
import { createRegimeRegularClient, type RegimeRegularClient } from "@trs/engine-client"
import { eq } from "drizzle-orm"
import type { FastifyReply, FastifyRequest } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { currentApiKey } from "../api-keys/plugin.js"
import {
  type Location,
  invoiceSchema,
  locationMatches,
  toEngineInput,
} from "../calculations/invoice.js"
import { UFS } from "../clients/fiscal-profile.js"
import { type Db, withOffice } from "../db/client.js"
import { clientFiscalProfiles } from "../db/schema.js"
import { problem, problemSchema, sendProblem } from "../problem.js"
import { ENGINE_NAME, plain } from "./reference.js"

/** What the route calls on the regime-regular engine (a mock in unit tests). */
export type CalculationEngine = Pick<
  RegimeRegularClient,
  "getVersion" | "calculateRegimeGeralWithObservability"
>

/** Defaults of the client company, read from its fiscal profile (BE-02.3). */
export interface ClientDefaults {
  regime: string | null
  uf: string | null
  municipalityCode: string | null
}

export type Authenticate = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>

export interface CalculationOptions {
  /** `app.requireApiKey("calculations:write")`; BE-03.2 rate limits in its `onAuthenticated`. */
  authenticate: Authenticate[]
  /** Reads the client's defaults under its office (RLS); null when it has no profile. */
  loadDefaults: (officeId: string, clientId: string) => Promise<ClientDefaults | null>
  engineUrl?: string | undefined
  timeoutMs: number
  /** Replaces the HTTP client (tests). */
  engine?: CalculationEngine
}

/** Regimes of the regime-regular engine. Simples Nacional and MEI come in a follow-up. */
const REGULAR_REGIMES = new Set(["lucro_presumido", "lucro_real"])
const VERSION_TTL_MS = 5 * 60 * 1000

const engineValues = z.record(z.string(), z.unknown())
const responseSchema = z.object({
  engine: z.object({ name: z.string(), version: z.string() }),
  dataVersion: z.string(),
  regime: z.literal("regular"),
  estimate: z.boolean().describe("Reference rates are provisional: results are estimates"),
  location: z.object({ uf: z.string(), municipalityCode: z.string() }),
  totals: engineValues.describe("Engine totals (ValoresTotaisDomain), decimals as text"),
  items: z.array(
    z.object({
      number: z.number().int(),
      status: z.enum(["calculated", "not-calculated"]),
      engineStatus: z.string().optional(),
      taxes: engineValues
        .optional()
        .describe("Engine result of the item (tribCalc) with its calculation memory"),
      errors: z.array(engineValues).optional(),
    }),
  ),
})

/** Reads the defaults from `client_fiscal_profiles` (forced RLS: the office scopes the read). */
export function profileDefaults(db: Db): CalculationOptions["loadDefaults"] {
  return async (officeId, clientId) => {
    const [row] = await withOffice(db, officeId, (tx) =>
      tx
        .select({
          regime: clientFiscalProfiles.regime,
          uf: clientFiscalProfiles.uf,
          municipalityCode: clientFiscalProfiles.municipalityCode,
        })
        .from(clientFiscalProfiles)
        .where(eq(clientFiscalProfiles.clientId, clientId)),
    )
    return row ?? null
  }
}

const CALCULATION_DESCRIPTION = [
  "Sends the invoice to the official Receita Federal engine and returns its totals and the",
  "calculation memory of each item. Regime, UF and municipality default to the client's fiscal",
  "profile. Results are estimates while reference rates are provisional.",
  "",
  "Errors: 400 invalid body (`errors` lists each field), 401 missing or invalid key, 403 key",
  "without the `calculations:write` scope, 422 business rule (`code`), 429 rate limit (see the",
  "`Retry-After` header), 502/504 engine failure or timeout, 503 engine not configured.",
].join("\n")

/** POST /v1/calculations: CBS, IBS and IS of one invoice by the official engine (RF-11). */
export const calculationRoutes: FastifyPluginAsyncZod<CalculationOptions> = (app, options) => {
  const engine =
    options.engine ??
    (options.engineUrl === undefined
      ? undefined
      : createRegimeRegularClient({ baseUrl: options.engineUrl, timeoutMs: options.timeoutMs }))
  let version: { value: { app: string; db: string }; until: number } | undefined

  // Invoice values are fiscal data: the request log shows the route pattern only.
  app.addHook("onRoute", (route) => {
    route.logSerializers = {
      ...route.logSerializers,
      req: (req: FastifyRequest) => `${req.method} ${route.url}`,
    }
  })

  const unprocessable = (request: FastifyRequest, code: string, detail: string) =>
    problem(request, 422, { code, detail })

  app.post(
    "/",
    {
      preHandler: options.authenticate,
      schema: {
        tags: ["calculations"],
        summary: "Calculate CBS, IBS and IS of an invoice with the official engine",
        description: CALCULATION_DESCRIPTION,
        security: [{ apiKey: [] }],
        body: invoiceSchema,
        response: {
          200: responseSchema,
          400: problemSchema,
          401: problemSchema,
          403: problemSchema,
          422: problemSchema,
          429: problemSchema,
          502: problemSchema,
          503: problemSchema,
          504: problemSchema,
        },
      },
    },
    async (request, reply) => {
      const key = currentApiKey(request)
      if (engine === undefined) {
        return sendProblem(
          reply,
          problem(request, 503, { detail: "The calculation engine is not available right now." }),
        )
      }
      const defaults = await options.loadDefaults(key.officeId, key.clientId)
      const regime = defaults?.regime ?? null
      if (regime === null) {
        return sendProblem(
          reply,
          unprocessable(
            request,
            "REGIME_MISSING",
            "Set the client's regime in its fiscal profile.",
          ),
        )
      }
      if (!REGULAR_REGIMES.has(regime)) {
        return sendProblem(
          reply,
          unprocessable(
            request,
            "REGIME_NOT_SUPPORTED",
            "Simples Nacional and MEI invoices are not supported yet.",
          ),
        )
      }
      const body = request.body
      const uf = body.uf ?? UFS.find((u) => u === defaults?.uf)
      const municipalityCode = body.municipalityCode ?? defaults?.municipalityCode ?? undefined
      if (uf === undefined || municipalityCode === undefined) {
        return sendProblem(
          reply,
          unprocessable(
            request,
            "LOCATION_MISSING",
            "Send uf and municipalityCode or set them in the client's fiscal profile.",
          ),
        )
      }
      const location: Location = { uf, municipalityCode }
      if (!locationMatches(location)) {
        return sendProblem(
          reply,
          unprocessable(request, "LOCATION_MISMATCH", "municipalityCode does not belong to uf."),
        )
      }

      const started = performance.now()
      if (version === undefined || version.until < Date.now()) {
        const found = await engine.getVersion()
        if (found.ok) {
          const app = found.value.versaoApp ?? "unknown"
          const db = found.value.versaoDb ?? "unknown"
          version = { value: { app, db }, until: Date.now() + VERSION_TTL_MS }
        }
      }
      const result = await engine.calculateRegimeGeralWithObservability(
        toEngineInput(request.id, body, location),
        {},
      )
      // p95 of the engine call (RNF-03): duration and size only, never the invoice values.
      request.log.info(
        { engineMs: Math.round(performance.now() - started), items: body.items.length },
        "invoice calculated",
      )
      if (!result.ok) {
        const failure = result.error
        request.log.warn(
          { engineError: failure.kind, status: "status" in failure ? failure.status : undefined },
          "calculation engine call failed",
        )
        if (failure.kind === "problem" && failure.status >= 400 && failure.status < 500) {
          return sendProblem(
            reply,
            problem(request, 422, {
              code: failure.code ?? "ENGINE_REJECTED",
              detail: failure.detail ?? "The engine rejected the invoice.",
            }),
          )
        }
        const status = failure.kind === "timeout" ? 504 : 502
        return sendProblem(
          reply,
          problem(request, status, { detail: "The calculation engine did not answer. Try again." }),
        )
      }

      const { total, items } = result.value
      return reply.code(200).send({
        engine: { name: ENGINE_NAME, version: version?.value.app ?? "unknown" },
        dataVersion: version?.value.db ?? "unknown",
        regime: "regular" as const,
        estimate: true,
        location,
        totals: plain(total ?? {}) as Record<string, unknown>,
        items: items.map((item, index) => ({
          number: item.nObj ?? index + 1,
          status: item.status,
          ...(item.estadoItem === undefined ? {} : { engineStatus: item.estadoItem }),
          ...(item.status === "calculated"
            ? { taxes: plain(item.tribCalc ?? {}) as Record<string, unknown> }
            : { errors: item.errors.map((e) => ({ ...e })) }),
        })),
      })
    },
  )

  return Promise.resolve()
}
