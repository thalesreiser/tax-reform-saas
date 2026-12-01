import { describe, expect, it } from "vitest"
import { BucketMissingError, officeBucket, supabaseStorage } from "../src/dashboard/storage.js"

const KEY = "test-service-key-not-real"

function recorder(status = 200, body = `{"echo":"${KEY}"}`) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: typeof globalThis.fetch = (url, init) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} })
    return Promise.resolve(new Response(body, { status }))
  }
  return { calls, fetch }
}

describe("supabaseStorage", () => {
  it("uploads to the bucket path with the key read at call time", async () => {
    const env: { key?: string } = {}
    const { calls, fetch } = recorder()
    const storage = supabaseStorage({
      url: "https://example.supabase.co",
      serviceKey: () => env.key,
      fetch,
    })
    await expect(storage.put("painel-o", "c/u.csv", Buffer.from("a"), "text/csv")).rejects.toThrow(
      "not configured",
    )
    env.key = KEY
    await storage.put("painel-o", "c/u.csv", Buffer.from("a"), "text/csv")
    expect(calls[0]?.url).toBe(
      "https://example.supabase.co/storage/v1/object/painel-o/c/u.csv",
    )
    expect(calls[0]?.init.method).toBe("POST")
  })

  it("deletes by prefixes and skips an empty list", async () => {
    const { calls, fetch } = recorder()
    const storage = supabaseStorage({
      url: "https://example.supabase.co",
      serviceKey: () => KEY,
      fetch,
    })
    await storage.remove("b", [])
    await storage.remove("b", ["o/c/u.csv"])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.init.body).toBe('{"prefixes":["o/c/u.csv"]}')
  })

  it("reports a failure with the status only, never the key", async () => {
    const { fetch } = recorder(403)
    const storage = supabaseStorage({
      url: "https://x.test",
      serviceKey: () => KEY,
      fetch,
    })
    const error = await storage.put("b", "p", Buffer.from("a"), "text/csv").catch((e: Error) => e)
    expect(error).toMatchObject({ statusCode: 503, message: "File storage answered 403." })
    expect(String(error)).not.toContain(KEY)
  })

  it("maps a missing bucket to the onboarding error", async () => {
    const { fetch } = recorder(400, '{"statusCode":"404","error":"Bucket not found"}')
    const storage = supabaseStorage({ url: "https://x.test", serviceKey: () => KEY, fetch })
    const error = await storage.put("b", "p", Buffer.from("a"), "text/csv").catch((e: Error) => e)
    expect(error).toBeInstanceOf(BucketMissingError)
  })

  it("names an office's bucket deterministically within Supabase's limits", () => {
    const bucket = officeBucket("6F1C2A3B-4D5E-4F60-8A71-92B3C4D5E6F7")
    expect(bucket).toBe("painel-6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7")
    expect(bucket).toMatch(/^[a-z0-9][a-z0-9-]{2,62}$/)
  })
})
