import { describe, expect, it } from "vitest"
import { testConnection } from "../src/lib/connection"

const settings = { environment: "test", apiKey: `trs_test_0123456789ab_${"a".repeat(43)}` } as const
const urls = { test: "https://api.example.com", live: undefined }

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
      return answer(200, { valid: false })(input, init)
    }
    expect(await testConnection(settings, urls, spy)).toEqual({ status: "connected" })
    expect(seen?.url).toBe("https://api.example.com/v1/xml/validate")
    expect(seen?.headers.get("authorization")).toBe(`Bearer ${settings.apiKey}`)
  })

  it.each([
    [401, "invalid-key"],
    [403, "missing-scope"],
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
