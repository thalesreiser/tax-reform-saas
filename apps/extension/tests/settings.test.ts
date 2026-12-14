import { describe, expect, it } from "vitest"
import {
  clearSettings,
  loadSettings,
  saveSettings,
  validateSettings,
  type KeyValueStore,
} from "../src/lib/settings"

const TEST_KEY = `trs_test_0123456789ab_${"a".repeat(43)}`

function memoryStore(): KeyValueStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    get: (keys) => Promise.resolve(Object.fromEntries(keys.map((k) => [k, data[k]]))),
    set: (items) => {
      Object.assign(data, items)
      return Promise.resolve()
    },
    remove: (keys) => {
      for (const k of keys) delete data[k]
      return Promise.resolve()
    },
  }
}

describe("settings", () => {
  it("round-trips a valid key", async () => {
    const store = memoryStore()
    await saveSettings(store, { environment: "test", apiKey: TEST_KEY })
    expect(await loadSettings(store)).toEqual({ environment: "test", apiKey: TEST_KEY })
  })

  it("refuses a key of another environment", async () => {
    const store = memoryStore()
    expect(validateSettings({ environment: "live", apiKey: TEST_KEY })).toBe("environment-mismatch")
    await expect(saveSettings(store, { environment: "live", apiKey: TEST_KEY })).rejects.toThrow()
    expect(store.data).toEqual({})
  })

  it("refuses malformed keys", () => {
    expect(validateSettings({ environment: "test", apiKey: "abc" })).toBe("invalid-key")
  })

  it("ignores tampered storage and clears", async () => {
    const store = memoryStore()
    await store.set({ environment: "live", apiKey: TEST_KEY })
    expect(await loadSettings(store)).toBeNull()
    await clearSettings(store)
    expect(store.data).toEqual({})
  })
})
