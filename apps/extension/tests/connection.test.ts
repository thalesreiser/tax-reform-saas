import { describe, expect, it } from "vitest"
import { connectionMessage, testConnection } from "../src/lib/connection"

const settings = { environment: "test", apiKey: `trs_test_0123456789ab_${"a".repeat(43)}` } as const
const urls = { test: "https://api.example.com", live: undefined }
// Fictional client; the CNPJ is a masked test value.
const client = { name: "Empresa Fictícia", cnpjMasked: "TE.***.***/****-01" }
const me = (scopes: string[]) => ({
  key: { prefix: "trs_test_0123456789ab", environment: "test", scopes },
  client,
})

function answer(status: number, body: unknown = {}): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    )
}

describe("testConnection", () => {
  it("sends the key as Bearer to the chosen environment", async () => {
    let seen: Request | undefined
    const spy: typeof fetch = (input, init) => {
      seen = new Request(input, init)
      return answer(200, me(["xml:write"]))(input, init)
    }
    const result = await testConnection(settings, urls, spy)
    expect(result).toEqual({ status: "connected", client })
    expect(connectionMessage(result)).toBe(
      "Conectado como Empresa Fictícia (CNPJ TE.***.***/****-01).",
    )
    expect(seen?.method).toBe("GET")
    expect(seen?.url).toBe("https://api.example.com/v1/me")
    expect(seen?.headers.get("authorization")).toBe(`Bearer ${settings.apiKey}`)
  })

  it("flags a key without the xml:write scope", async () => {
    const result = await testConnection(settings, urls, answer(200, me(["reference:read"])))
    expect(result).toEqual({ status: "missing-scope", client })
  })

  it("quotes the request id after an error", () => {
    expect(connectionMessage({ status: "invalid-key", requestId: "req-1" })).toBe(
      "Chave inválida, revogada ou de outro ambiente. (código req-1)",
    )
  })

  it.each([
    [401, "invalid-key"],
    [403, "error"],
    [429, "rate-limited"],
    [500, "error"],
  ])("maps HTTP %i to %s", async (status, expected) => {
    const body = { status, title: "x", requestId: "req-1" }
    const result = await testConnection(settings, urls, answer(status, body))
    expect(result).toEqual({ status: expected, requestId: "req-1" })
  })

  it("reports network failures", async () => {
    const failing: typeof fetch = () => Promise.reject(new TypeError("offline"))
    expect(await testConnection(settings, urls, failing)).toEqual({ status: "unreachable" })
  })

  it("does not call an environment without a URL", async () => {
    const live = { environment: "live", apiKey: settings.apiKey } as const
    expect(await testConnection(live, urls, answer(200))).toEqual({ status: "unavailable" })
  })
})
