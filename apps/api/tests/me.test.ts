import Fastify, { type FastifyRequest } from "fastify"
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod"
import { afterEach, describe, expect, it, vi } from "vitest"
import { errorHandler } from "../src/problem.js"
import { type MeClient, maskCnpj, meRoutes } from "../src/routes/me.js"

// Fictional client of a fictional office; the key is a made-up test value.
const KEY = {
  keyId: "00000000-0000-4000-8000-000000000001",
  officeId: "00000000-0000-4000-8000-000000000002",
  clientId: "00000000-0000-4000-8000-000000000003",
  scopes: ["xml:write" as const],
}
const TOKEN = `trs_test_0123456789ab_${"a".repeat(43)}`
const CLIENT: MeClient = {
  legalName: "Empresa Fictícia de Teste Ltda",
  tradeName: "Fictícia",
  cnpj: "TESTAB00000001",
}

let closeApp: (() => Promise<unknown>) | undefined
afterEach(async () => {
  await closeApp?.()
  closeApp = undefined
})

async function start(client: MeClient | null = CLIENT) {
  const app = Fastify()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(errorHandler)
  app.decorateRequest("apiKey", null)
  const authenticate = vi.fn((request: FastifyRequest) => {
    request.apiKey = KEY
    return Promise.resolve(undefined)
  })
  const loadClient = vi.fn(() => Promise.resolve(client))
  await app.register(meRoutes, { prefix: "/v1/me", authenticate: [authenticate], loadClient })
  await app.ready()
  closeApp = () => app.close()
  return { app, authenticate, loadClient }
}

const get = (app: Awaited<ReturnType<typeof start>>["app"]) =>
  app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${TOKEN}` } })

describe("GET /v1/me", () => {
  it("returns the key prefix, environment, scopes and the masked client", async () => {
    const { app, authenticate, loadClient } = await start()
    const res = await get(app)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      key: { prefix: "trs_test_0123456789ab", environment: "test", scopes: ["xml:write"] },
      client: { name: "Fictícia", cnpjMasked: "TE.***.***/****-01" },
    })
    expect(authenticate).toHaveBeenCalledOnce()
    expect(loadClient).toHaveBeenCalledWith(KEY.officeId, KEY.clientId)
    expect(res.body).not.toContain(CLIENT.cnpj)
    expect(res.body).not.toContain(KEY.officeId)
  })

  it("falls back to the legal name without a trade name", async () => {
    const { app } = await start({ ...CLIENT, tradeName: null })
    expect((await get(app)).json()).toMatchObject({ client: { name: CLIENT.legalName } })
  })

  it("answers 404 when the client is gone", async () => {
    const { app } = await start(null)
    expect((await get(app)).statusCode).toBe(404)
  })
})

describe("maskCnpj", () => {
  it("keeps only the first and last two characters", () => {
    expect(maskCnpj("12345678000190")).toBe("12.***.***/****-90")
  })
})
