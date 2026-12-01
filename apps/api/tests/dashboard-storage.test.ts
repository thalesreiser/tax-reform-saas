import { describe, expect, it } from "vitest"
import { supabaseStorage } from "../src/dashboard/storage.js"

const KEY = "test-service-key-not-real"

function recorder(status = 200) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: typeof globalThis.fetch = (url, init) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} })
    return Promise.resolve(new Response(`{"echo":"${KEY}"}`, { status }))
  }
  return { calls, fetch }
}

describe("supabaseStorage", () => {
  it("uploads to the bucket path with the key read at call time", async () => {
    const env: { key?: string } = {}
    const { calls, fetch } = recorder()
    const storage = supabaseStorage({
      url: "https://example.supabase.co",
      bucket: "dashboard-uploads",
      serviceKey: () => env.key,
      fetch,
    })
    await expect(storage.put("o/c/u.csv", Buffer.from("a"), "text/csv")).rejects.toThrow(
      "not configured",
    )
    env.key = KEY
    await storage.put("o/c/u.csv", Buffer.from("a"), "text/csv")
    expect(calls[0]?.url).toBe(
      "https://example.supabase.co/storage/v1/object/dashboard-uploads/o/c/u.csv",
    )
    expect(calls[0]?.init.method).toBe("POST")
  })

  it("deletes by prefixes and skips an empty list", async () => {
    const { calls, fetch } = recorder()
    const storage = supabaseStorage({
      url: "https://example.supabase.co",
      bucket: "b",
      serviceKey: () => KEY,
      fetch,
    })
    await storage.remove([])
    await storage.remove(["o/c/u.csv"])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.init.body).toBe('{"prefixes":["o/c/u.csv"]}')
  })

  it("reports a failure with the status only, never the key", async () => {
    const { fetch } = recorder(403)
    const storage = supabaseStorage({
      url: "https://x.test",
      bucket: "b",
      serviceKey: () => KEY,
      fetch,
    })
    const error = await storage.put("p", Buffer.from("a"), "text/csv").catch((e: Error) => e)
    expect(error).toMatchObject({ statusCode: 503, message: "File storage answered 403." })
    expect(String(error)).not.toContain(KEY)
  })
})
