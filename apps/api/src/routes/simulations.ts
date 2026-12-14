import { type Regime, type ReformEngine, simulate } from "@trs/simulation"
import { TRANSITION_YEARS } from "@trs/shared-types"
import Decimal from "decimal.js"
import { and, desc, eq, inArray } from "drizzle-orm"
import type { FastifyRequest } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { currentOffice } from "../auth/plugin.js"
import { profileCompleteness } from "../clients/fiscal-profile.js"
import { type Db, withOffice } from "../db/client.js"
import { SIMULATION_SCENARIOS, type SimulationScenario, simulations } from "../db/schema.js"
import { problem, problemSchema, sendProblem } from "../problem.js"
import { toSimulationProfile } from "../simulations/profile.js"
import { forCompleteness, load } from "./fiscal-profile.js"
import type { Authenticate } from "./reference.js"

export interface SimulationRoutesOptions {
  db: Db
  authenticate: Authenticate[]
  /** Adapter of @trs/simulation over engine-client; undefined: POST answers 503. */
  engine: ReformEngine | undefined
}

/** Scenario of the web form (FE-03.1) -> regime of the orchestrator; hybrid is not built yet. */
const SCENARIO_REGIME: Record<SimulationScenario, Regime | null> = {
  simples_nacional: "SIMPLES",
  simples_hybrid: null,
  lucro_presumido: "PRESUMIDO",
  lucro_real: "REAL",
}
export const HYBRID_PENDING =
  "Simples com IBS/CBS fora do DAS aguarda decisão sobre as regras de transição; cenário não simulado."
/**
 * Format of the stored `result` JSON. Rows without the field are format 1 (BE-02.4): engine lines
 * with null base/rate and no legal sources. Format 2 (MOT-03.2c) adds `sources` on current-tax
 * lines, engine base/rate, `engineMemory` and `simplesDas` on years. Readers accept both.
 */
export const RESULT_FORMAT_VERSION = 2
export const PROVISIONAL_NOTICE =
  "Estimativa: alíquotas de referência provisórias, sujeitas a resolução do Senado."

const year = z.number().int().min(TRANSITION_YEARS[0]).max(TRANSITION_YEARS[7])
const createBody = z
  .object({
    profileVersion: z.number().int().min(0),
    scenarios: z.array(z.enum(SIMULATION_SCENARIOS)).min(1).max(4),
    fromYear: year,
    toYear: year,
    label: z.string().trim().min(1).max(120).nullable(),
    /** Municipal ISS rate in percent; overrides the fiscal profile's `issRate` for this run. */
    issRate: z
      .string()
      .regex(/^\d{1,2}(\.\d{1,4})?$/)
      .optional(),
  })
  .refine((b) => b.fromYear <= b.toYear, { path: ["toYear"], message: "toYear < fromYear" })

const summarySchema = z.object({
  id: z.uuid(),
  status: z.enum(["done", "failed"]),
  label: z.string().nullable(),
  profileVersion: z.number().int(),
  scenarios: z.array(z.enum(SIMULATION_SCENARIOS)),
  fromYear: z.number().int(),
  toYear: z.number().int(),
  engineTags: z.array(z.string()),
  ruleVersions: z.array(z.string()),
  provisional: z.boolean(),
  createdAt: z.iso.datetime(),
})
const detailSchema = summarySchema.extend({ result: z.record(z.string(), z.unknown()).nullable() })
const compareSchema = z.object({
  simulations: z.array(summarySchema),
  rows: z.array(
    z.object({
      scenario: z.enum(SIMULATION_SCENARIOS),
      year: z.number().int(),
      totals: z
        .array(z.string().nullable())
        .describe("Total per simulation, in `simulations` order"),
    }),
  ),
})

const clientParams = z.object({ id: z.uuid() })
const authErrors = { 400: problemSchema, 401: problemSchema, 403: problemSchema }
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

/** Decimals become text (never JS numbers), recursively; the stored JSON is reproducible. */
export function toJson(value: unknown): unknown {
  if (Decimal.isDecimal(value)) return value.toFixed()
  if (Array.isArray(value)) return value.map(toJson)
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJson(v)]))
  }
  return value
}

type Row = typeof simulations.$inferSelect
const summary = (r: Row) => ({
  id: r.id,
  status: r.status,
  label: r.label,
  profileVersion: r.profileVersion,
  scenarios: r.scenarios,
  fromYear: r.fromYear,
  toYear: r.toYear,
  engineTags: r.engineTags,
  ruleVersions: r.ruleVersions,
  provisional: r.provisional,
  createdAt: r.createdAt.toISOString(),
})

interface StoredScenario {
  scenario: SimulationScenario
  years: { year: number; total: string | null }[]
}

/**
 * Simulations of a client (RF-04 to RF-07, BE-02.4): run and store, list, reopen and compare.
 * The run is synchronous; the stored row is immutable and carries engine tags and rule versions.
 */
export const simulationRoutes: FastifyPluginAsyncZod<SimulationRoutesOptions> = (app, options) => {
  const { db, engine } = options
  const preHandler = options.authenticate

  // Fiscal data: the request log shows the route pattern only.
  app.addHook("onRoute", (route) => {
    route.logSerializers = {
      ...route.logSerializers,
      req: (req: FastifyRequest) => `${req.method} ${route.url}`,
    }
  })

  app.post(
    "/v1/clients/:id/simulations",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Run and store a simulation of the client's fiscal profile",
        params: clientParams,
        body: createBody,
        response: {
          201: z.object({
            id: z.uuid(),
            status: z.enum(["done", "failed"]),
            createdAt: z.iso.datetime(),
          }),
          ...authErrors,
          404: problemSchema,
          412: problemSchema,
          422: problemSchema,
          503: problemSchema,
        },
      },
    },
    async (request, reply) => {
      if (engine === undefined) throw httpError(503, "The simulation engine is not available.")
      const office = currentOffice(request)
      const clientId = request.params.id
      const body = request.body
      const scenarios = SIMULATION_SCENARIOS.filter((s) => body.scenarios.includes(s))
      const regimes = scenarios.flatMap((s) => SCENARIO_REGIME[s] ?? [])

      const fiscal = await withOffice(db, office.id, (tx) => load(tx, clientId))
      if (fiscal.version !== body.profileVersion) {
        throw httpError(412, "The profile changed since it was read. Reload and try again.")
      }
      const completeness = profileCompleteness(forCompleteness(fiscal))
      const issues = Object.values(completeness.needs).flat()
      const mapped = toSimulationProfile(fiscal, regimes, body.issRate)
      const all = [...issues, ...(mapped.ok ? [] : mapped.issues)]
      if (all.length > 0 || !mapped.ok) {
        const errors = all.map((i) => ({
          location: "fiscalProfile",
          pointer: `/${i.field}`,
          detail: i.problem,
        }))
        return sendProblem(
          reply,
          problem(request, 422, {
            code: "profile_incomplete",
            detail: "The fiscal profile is incomplete for this simulation.",
            errors,
          }),
        )
      }

      const years = TRANSITION_YEARS.filter((y) => y >= body.fromYear && y <= body.toYear)
      let status: "done" | "failed" = "done"
      let result: Record<string, unknown> | null = null
      let engineTags: string[] = []
      let ruleVersions: string[] = []
      let provisional = false
      try {
        const run =
          regimes.length === 0 ? null : await simulate(mapped.profile, engine, { regimes, years })
        const byRegime = new Map(run?.scenarios.map((s) => [s.regime, s]))
        result = {
          resultFormatVersion: RESULT_FORMAT_VERSION,
          scenarios: scenarios.map((scenario) => {
            const regime = SCENARIO_REGIME[scenario]
            const found = regime === null ? undefined : byRegime.get(regime)
            return found === undefined
              ? { scenario, status: "pending-decision", years: [], notices: [HYBRID_PENDING] }
              : { scenario, status: "computed", years: toJson(found.years) }
          }),
          notices: run?.provisional === true ? [PROVISIONAL_NOTICE] : [],
        }
        engineTags = run?.engineTags ?? []
        ruleVersions = run?.ruleVersions ?? []
        provisional = run?.provisional ?? false
      } catch (error) {
        // A rule outside its table (e.g. RBT12 above the Simples ceiling) fails the run, recorded.
        request.log.warn({ err: error }, "simulation failed")
        status = "failed"
      }

      const [row] = await withOffice(db, office.id, (tx) =>
        tx
          .insert(simulations)
          .values({
            officeId: office.id,
            clientId,
            profileVersion: fiscal.version,
            scenarios,
            fromYear: body.fromYear,
            toYear: body.toYear,
            label: body.label,
            status,
            result,
            engineTags,
            ruleVersions,
            provisional,
            createdBy: office.userId,
          })
          .returning(),
      )
      if (row === undefined) throw new Error("Insert returned no row.")
      return reply
        .code(201)
        .send({ id: row.id, status: row.status, createdAt: row.createdAt.toISOString() })
    },
  )

  app.get(
    "/v1/clients/:id/simulations",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Stored simulations of the client, newest first (at most 100)",
        params: clientParams,
        response: {
          200: z.object({ items: z.array(summarySchema) }),
          ...authErrors,
          404: problemSchema,
        },
      },
    },
    async (request) => {
      const rows = await withOffice(db, currentOffice(request).id, async (tx) => {
        await load(tx, request.params.id) // 404 for a client of another office
        return tx
          .select()
          .from(simulations)
          .where(eq(simulations.clientId, request.params.id))
          .orderBy(desc(simulations.createdAt))
          .limit(100)
      })
      return { items: rows.map(summary) }
    },
  )

  app.get(
    "/v1/clients/:id/simulations/compare",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Yearly totals of 2 to 5 stored simulations side by side",
        params: clientParams,
        querystring: z.object({
          ids: z
            .string()
            .transform((s) => s.split(","))
            .pipe(z.array(z.uuid()).min(2).max(5)),
        }),
        response: { 200: compareSchema, ...authErrors, 404: problemSchema },
      },
    },
    async (request) => {
      const ids = [...new Set(request.query.ids)]
      const rows = await withOffice(db, currentOffice(request).id, (tx) =>
        tx
          .select()
          .from(simulations)
          .where(and(eq(simulations.clientId, request.params.id), inArray(simulations.id, ids))),
      )
      if (rows.length !== ids.length) throw httpError(404, "Simulation not found.")
      const ordered = ids.flatMap((id) => rows.filter((r) => r.id === id))
      const stored = ordered.map((r) => (r.result?.scenarios as StoredScenario[] | undefined) ?? [])
      const out: z.output<typeof compareSchema>["rows"] = []
      for (const scenario of SIMULATION_SCENARIOS) {
        for (const y of TRANSITION_YEARS) {
          const totals = stored.map(
            (list) =>
              list.find((s) => s.scenario === scenario)?.years.find((v) => v.year === y)?.total ??
              null,
          )
          if (totals.some((t) => t !== null)) out.push({ scenario, year: y, totals })
        }
      }
      return { simulations: ordered.map(summary), rows: out }
    },
  )

  app.get(
    "/v1/clients/:id/simulations/:simulationId",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "A stored simulation with its yearly results and calculation memory",
        params: z.object({ id: z.uuid(), simulationId: z.uuid() }),
        response: { 200: detailSchema, ...authErrors, 404: problemSchema },
      },
    },
    async (request) => {
      const [row] = await withOffice(db, currentOffice(request).id, (tx) =>
        tx
          .select()
          .from(simulations)
          .where(
            and(
              eq(simulations.clientId, request.params.id),
              eq(simulations.id, request.params.simulationId),
            ),
          ),
      )
      if (row === undefined) throw httpError(404, "Simulation not found.")
      return { ...summary(row), result: row.result }
    },
  )

  return Promise.resolve()
}
