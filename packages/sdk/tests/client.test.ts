import { describe, expect, it, vi } from "vitest"
import {
  ApiError,
  type Calculation,
  type Invoice,
  NetworkError,
  RateLimitError,
  TaxReformClient,
  TimeoutError,
  parseRetryAfter,
} from "../src/index.js"

// Fictional invoice, same as the API's OpenAPI example.
const invoice: Invoice = {
  issuedAt: "2027-01-15T10:00:00-03:00",
  uf: "SP",
  municipalityCode: "3550308",
  documentModel: 55,
  items: [
    {
      ncm: "84713012",
      cst: "000",
      cClassTrib: "000001",
      taxBase: "1000.00",
      quantity: "1",
      unit: "UN",
      nominalRates: { cbs: "0.9", ibsState: "0.1", ibsMunicipal: "0" },
    },
  ],
}

const calculation: Calculation = {
  engine: { name: "calculadora-rtc-regime-regular", version: "1.0.0" },
  dataVersion: "2026-11-01",
  regime: "regular",
  estimate: true,
  location: { uf: "SP", municipalityCode: "3550308" },
  totals: { vCBS: "9.00", vIBS: "1.00" },
  items: [{ number: 1, status: "calculated", taxes: { vCBS: "9.00" } }],
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": status < 400 ? "application/json" : "application/problem+json",
      ...headers,
    },
  })

const problem = (status: number, code?: string) => ({
  type: "about:blank",
  title: "Error",
  status,
  detail: "Something failed.",
  requestId: "req-1",
  ...(code === undefined ? {} : { code }),
})

type Extra = Partial<{ maxRetries: number; timeoutMs: number; maxRetryDelayMs: number }>

function client(fetch: typeof globalThis.fetch, extra: Extra = {}) {
  return new TaxReformClient({
    apiKey: "trs_test_key",
    baseUrl: "https://api.test/",
    fetch,
    ...extra,
  })
}

describe("TaxReformClient", () => {
  it("calculates a sample invoice and keeps decimals as text", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(200, calculation))
    const result = await client(fetch).calculate(invoice)

    expect(result).toEqual(calculation)
    expect(result.totals["vCBS"]).toBe("9.00")
    const [url, init] = fetch.mock.calls[0] ?? []
    expect(url).toBe("https://api.test/v1/calculations")
    expect(init?.method).toBe("POST")
    expect((init?.headers as Record<string, string>)["authorization"]).toBe("Bearer trs_test_key")
    expect(init?.body).toContain('"taxBase":"1000.00"')
  })

  it("gets the key and its client with me(), without a body", async () => {
    const me = {
      key: { prefix: "trs_test_0123456789ab", environment: "test", scopes: ["xml:write"] },
      client: { name: "Empresa Fictícia", cnpjMasked: "TE.***.***/****-01" },
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(200, me))
    await expect(client(fetch).me()).resolves.toEqual(me)
    const [url, init] = fetch.mock.calls[0] ?? []
    expect(url).toBe("https://api.test/v1/me")
    expect(init?.method).toBe("GET")
    expect(init?.body).toBeUndefined()
    expect(init?.headers as Record<string, string>).not.toHaveProperty("content-type")
  })

  it("throws ApiError from me() on 401", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(401, problem(401)))
    await expect(client(fetch).me()).rejects.toBeInstanceOf(ApiError)
  })

  it("posts to the XML routes", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(200, { xml: "<IBSCBS/>", validation: { valid: true } }))
      .mockResolvedValueOnce(json(200, { valid: true }))
    const c = client(fetch)
    await c.generateXml({ ...invoice, documentType: "nfe" })
    await expect(c.validateXml({ documentType: "nfe", xml: "<IBSCBS/>" })).resolves.toEqual({
      valid: true,
    })
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "https://api.test/v1/xml/generate",
      "https://api.test/v1/xml/validate",
    ])
  })

  it("maps problem details to ApiError", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json(422, problem(422, "LOCATION_MISSING")))
    const error = await client(fetch)
      .calculate(invoice)
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 422, code: "LOCATION_MISSING", requestId: "req-1" })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("keeps the status when the error body is not JSON", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(
        new Response("bad gateway", { status: 502, headers: { "x-request-id": "req-2" } }),
      )
    await expect(client(fetch).calculate(invoice)).rejects.toMatchObject({
      status: 502,
      code: undefined,
      requestId: "req-2",
    })
  })

  it("retries a 429 after Retry-After", async () => {
    vi.useFakeTimers()
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(429, problem(429), { "retry-after": "2" }))
      .mockResolvedValueOnce(json(200, calculation))
    const pending = client(fetch).calculate(invoice)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toEqual(calculation)
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it("gives up with RateLimitError after maxRetries", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() => Promise.resolve(json(429, problem(429), { "retry-after": "0" })))
    const error = await client(fetch, { maxRetries: 1 })
      .calculate(invoice)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RateLimitError)
    expect(error).toMatchObject({ status: 429, retryAfter: 0 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("does not wait longer than maxRetryDelayMs", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json(429, problem(429), { "retry-after": "3600" }))
    await expect(client(fetch).calculate(invoice)).rejects.toMatchObject({ retryAfter: 3600 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("throws TimeoutError when the API does not answer", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
        }),
    )
    await expect(client(fetch, { timeoutMs: 10 }).calculate(invoice)).rejects.toBeInstanceOf(
      TimeoutError,
    )
  })

  it("wraps connection failures in NetworkError", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("fetch failed"))
    await expect(client(fetch).calculate(invoice)).rejects.toBeInstanceOf(NetworkError)
  })

  it("requires apiKey and baseUrl", () => {
    expect(() => new TaxReformClient({ apiKey: "", baseUrl: "https://api.test" })).toThrow(
      TypeError,
    )
    expect(() => new TaxReformClient({ apiKey: "k", baseUrl: "" })).toThrow(TypeError)
  })
})

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates", () => {
    expect(parseRetryAfter("5")).toBe(5)
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:10 GMT", Date.UTC(2026, 0, 1))).toBe(10)
    expect(parseRetryAfter(null)).toBeUndefined()
    expect(parseRetryAfter("soon")).toBeUndefined()
  })
})
