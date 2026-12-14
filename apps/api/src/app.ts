import { randomUUID } from "node:crypto"
import fastifyCors from "@fastify/cors"
import fastifyRateLimit from "@fastify/rate-limit"
import fastifySwagger from "@fastify/swagger"
import Fastify from "fastify"
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod"
import { createRegimeRegularClient } from "@trs/engine-client"
import { type ReformEngine, createReformEngine } from "@trs/simulation"
import { createAuth } from "./auth/auth.js"
import { LogMailer, type Mailer } from "./auth/mailer.js"
import { type UploadStorage, supabaseStorage } from "./dashboard/storage.js"
import { registerAuth } from "./auth/plugin.js"
import type { Config } from "./config.js"
import { CnpjLookup, brasilApiProvider } from "./clients/lookup.js"
import { createDb } from "./db/client.js"
import { requireModule } from "./office/modules.js"
import { configOriginPolicy, isAllowedOrigin } from "./origins.js"
import { errorHandler, problem, sendProblem } from "./problem.js"
import { registerApiKeyAuth } from "./api-keys/plugin.js"
import { apiRateLimiter } from "./api-keys/rate-limit.js"
import { apiKeyRoutes } from "./routes/api-keys.js"
import { auditRoutes } from "./routes/audit.js"
import { calculationRoutes, profileDefaults } from "./routes/calculations.js"
import { clientDataRoutes } from "./routes/client-data.js"
import { clientRoutes } from "./routes/clients.js"
import { connectorTokenRoutes } from "./routes/connector-tokens.js"
import { dashboardRoutes } from "./routes/dashboard.js"
import { dashboardMappingRoutes } from "./routes/dashboard-mapping.js"
import { dashboardUploadRoutes } from "./routes/dashboard-uploads.js"
import { docsRoutes } from "./routes/docs.js"
import { fiscalProfileRoutes } from "./routes/fiscal-profile.js"
import { healthRoutes } from "./routes/health.js"
import { memberRoutes } from "./routes/members.js"
import { officeRoutes } from "./routes/office.js"
import { officeSettingsRoutes } from "./routes/office-settings.js"
import { referenceRoutes } from "./routes/reference.js"
import { simulationShareRoutes } from "./routes/simulation-share.js"
import { simulationRoutes } from "./routes/simulations.js"
import { xmlRoutes } from "./routes/xml.js"

export const REQUEST_ID_HEADER = "x-request-id"

/** Paths whose values must never reach the logs: credentials and API keys. */
const REDACTED = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
]

/** Introduction of the public reference (/docs); the policy lives in docs/api/versioning-policy.md. */
const API_DESCRIPTION = [
  "CBS, IBS and IS calculation for accounting offices and their clients.",
  "",
  "**Authentication.** Public routes take an API key of a client company as a bearer token.",
  "**Rate limits.** 60 requests per minute per key and 300 per minute per office (provisional);",
  "over the limit the API answers 429 with a `Retry-After` header in seconds.",
  "**Errors.** Every error is `application/problem+json` (RFC 9457) with a `requestId`.",
  "**Versioning.** The major version is in the path (`/v1`). Additive changes ship without notice;",
  "breaking changes go to a new major version, and a deprecated version keeps working for at",
  "least 12 months after `Deprecation` and `Sunset` headers announce it.",
  "Amounts are decimal text and results are estimates while reference rates are provisional.",
].join("\n")

/**
 * Request log line: the route pattern (e.g. `/v1/clients/:id`) instead of the URL, so ids and query
 * strings (which may carry fiscal data) never reach the logs. No headers or body.
 */
export function serializeRequest(request: {
  method?: string
  routeOptions?: { url?: string | undefined }
}) {
  return {
    method: request.method,
    route: request.routeOptions?.url ?? "unmatched",
  }
}

export interface AppDeps {
  /** E-mail transport; defaults to the log transport (no provider yet). */
  mailer?: Mailer
  /** CNPJ lookup; defaults to BrasilAPI (tests pass a fake). */
  cnpjLookup?: CnpjLookup
  /** Storage of the dashboard uploads; defaults to Supabase Storage (tests pass MemoryStorage). */
  uploadStorage?: UploadStorage
  /** Official-engine port of the simulator (tests pass a fake). */
  reformEngine?: ReformEngine
}

/**
 * Builds the API without listening, so tests use `app.inject()`. Routes added before
 * `app.ready()` are part of the OpenAPI document. The database pool connects on the first query.
 */
export async function buildApp(config: Config, deps: AppDeps = {}) {
  const base = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: { paths: REDACTED, censor: "[redacted]" },
      serializers: { req: serializeRequest },
    },
    // The id is always generated here: a client-supplied id is not trusted and never echoed.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // request.ip is the rate-limit key: only the configured proxy hops are trusted (none by default).
    trustProxy: (_address: string, hop: number) => hop < config.TRUST_PROXY_HOPS,
  })

  base.setValidatorCompiler(validatorCompiler)
  base.setSerializerCompiler(serializerCompiler)
  base.setErrorHandler(errorHandler)
  base.setNotFoundHandler((request, reply) =>
    sendProblem(reply, problem(request, 404, { detail: "Route not found." })),
  )
  base.addHook("onRequest", (request, reply, done) => {
    reply.header(REQUEST_ID_HEADER, request.id)
    done()
  })

  // CORS for the web app only: any other origin gets no CORS headers (and its preflight a 404).
  const origins = configOriginPolicy(config)
  await base.register(fastifyCors, {
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin, origins))
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["content-type"],
    exposedHeaders: ["retry-after", REQUEST_ID_HEADER],
    maxAge: 600,
  })

  const db = createDb(config.DATABASE_URL)
  base.addHook("onClose", () => db.close())

  // In memory, per instance: fine for one API process; a shared store comes with scaling.
  await base.register(fastifyRateLimit, { global: false })
  const mailer = deps.mailer ?? new LogMailer(base.log, config.NODE_ENV === "production")
  const auth = createAuth({ config, db, mailer, log: base.log, origins })
  registerAuth(base, { auth, db, baseUrl: config.BETTER_AUTH_URL })
  // Bearer API keys of the public API (BE-03.1), rate-limited and metered in Postgres (BE-03.2).
  registerApiKeyAuth(base, {
    db,
    pepper: config.API_KEY_PEPPER,
    environment: config.API_KEY_ENVIRONMENT,
    onAuthenticated: apiRateLimiter(db, {
      perKeyPerMinute: config.API_RATE_LIMIT_PER_KEY_PER_MINUTE,
      perOfficePerMinute: config.API_RATE_LIMIT_PER_OFFICE_PER_MINUTE,
    }),
  })

  const app = base.withTypeProvider<ZodTypeProvider>()

  await app.register(fastifySwagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "Tax reform API",
        description: API_DESCRIPTION,
        version: config.APP_VERSION,
      },
      tags: [
        { name: "system", description: "Health and metadata" },
        { name: "office", description: "The signed-in user's office: settings, logo, members" },
        { name: "reference", description: "Reference data of the official engines (cached)" },
        { name: "clients", description: "Client companies of the office and CNPJ lookup" },
        { name: "shared", description: "Share links opened by the business owner, without login" },
        { name: "connector", description: "Domínio local connector: pairing and version check" },
        {
          name: "calculations",
          description: "Public API (API key): CBS, IBS and IS of an invoice by the official engine",
        },
        {
          name: "xml",
          description:
            "Public API (API key): IBS/CBS XML group of an invoice by the official engine",
        },
      ],
      components: {
        securitySchemes: {
          // Public API (BE-03.1): `trs_live_…` / `trs_test_…` keys of one client company.
          apiKey: {
            type: "http",
            scheme: "bearer",
            description:
              "API key of one client company, created by its office: `Authorization: Bearer " +
              "trs_live_…` (production) or `trs_test_…` (sandbox). Scopes limit the routes.",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  })

  await app.register(healthRoutes, { version: config.APP_VERSION })
  await app.register(officeRoutes, { db })
  await app.register(officeSettingsRoutes, { db })
  await app.register(memberRoutes, { db, auth })
  await app.register(auditRoutes, { db })
  await app.register(referenceRoutes, {
    prefix: "/v1/reference",
    authenticate: [app.requireOffice],
    engineUrl: config.ENGINE_REGIME_REGULAR_URL,
    timeoutMs: config.ENGINE_TIMEOUT_MS,
    ttlSeconds: config.REFERENCE_CACHE_TTL_SECONDS,
  })

  await app.register(calculationRoutes, {
    prefix: "/v1/calculations",
    authenticate: [app.requireApiKey("calculations:write")],
    loadDefaults: profileDefaults(db),
    engineUrl: config.ENGINE_REGIME_REGULAR_URL,
    timeoutMs: config.ENGINE_TIMEOUT_MS,
  })
  await app.register(xmlRoutes, {
    prefix: "/v1/xml",
    authenticate: [app.requireApiKey("xml:write")],
    loadDefaults: profileDefaults(db),
    engineUrl: config.ENGINE_REGIME_REGULAR_URL,
    timeoutMs: config.ENGINE_TIMEOUT_MS,
  })

  await app.register(clientRoutes, {
    db,
    authenticate: [app.requireOffice],
    lookup:
      deps.cnpjLookup ??
      new CnpjLookup(
        brasilApiProvider({
          baseUrl: config.CNPJ_LOOKUP_URL,
          timeoutMs: config.CNPJ_LOOKUP_TIMEOUT_MS,
        }),
      ),
  })

  await app.register(clientDataRoutes, {
    db,
    authenticate: [app.requireOffice],
    storage: deps.uploadStorage ?? supabaseStorage({ url: config.SUPABASE_URL }),
  })
  await app.register(apiKeyRoutes, {
    db,
    authenticate: [app.requireOffice],
    pepper: config.API_KEY_PEPPER,
    environment: config.API_KEY_ENVIRONMENT,
  })
  // Domínio local connector tokens (DOM-03.1); hashed with the API key pepper.
  await app.register(connectorTokenRoutes, {
    db,
    authenticate: [app.requireOffice],
    pepper: config.API_KEY_PEPPER,
    minimumVersion: config.CONNECTOR_MIN_VERSION,
  })
  await app.register(fiscalProfileRoutes, { db, authenticate: [app.requireOffice] })
  // Dashboard routes need the `painel` add-on (BE-04.3); reports routes will use
  // requireModule(db, "relatorios") the same way.
  const painel = [app.requireOffice, requireModule(db, "painel")]
  await app.register(dashboardMappingRoutes, { db, authenticate: painel })
  await app.register(dashboardUploadRoutes, {
    db,
    authenticate: painel,
    storage: deps.uploadStorage ?? supabaseStorage({ url: config.SUPABASE_URL }),
  })
  await app.register(dashboardRoutes, { db, authenticate: painel })
  await app.register(simulationRoutes, {
    db,
    authenticate: [app.requireOffice],
    // Official regime-regular engine; without its URL POST /simulations answers 503.
    engine:
      deps.reformEngine ??
      (config.ENGINE_REGIME_REGULAR_URL === undefined
        ? undefined
        : createReformEngine({
            regimeRegular: createRegimeRegularClient({
              baseUrl: config.ENGINE_REGIME_REGULAR_URL,
              timeoutMs: config.ENGINE_TIMEOUT_MS,
            }),
          })),
  })

  // Share links (BE-02.6); the public read is rate-limited per IP and needs no login.
  await app.register(simulationShareRoutes, { db, authenticate: [app.requireOffice] })

  app.get("/openapi.json", { schema: { hide: true } }, () => app.swagger())
  await app.register(docsRoutes)

  return app
}

export type App = Awaited<ReturnType<typeof buildApp>>
