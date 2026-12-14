import { describe, expect, it } from "vitest"
import {
  DEFAULT_TEST_URL,
  apiHostPermissions,
  keyEnvironment,
  keyPrefix,
  resolveApiUrls,
} from "../src/lib/environments"

// Fictional keys in the API format; not real credentials.
const TEST_KEY = `trs_test_0123456789ab_${"a".repeat(43)}`
const LIVE_KEY = `trs_live_ba9876543210_${"b".repeat(43)}`

describe("resolveApiUrls", () => {
  it("defaults test to staging and leaves live disabled", () => {
    expect(resolveApiUrls({})).toEqual({ test: DEFAULT_TEST_URL, live: undefined })
  })

  it("keeps only the https origin", () => {
    const urls = resolveApiUrls({ WXT_API_URL_LIVE: "https://api.example.com/v1/" })
    expect(urls.live).toBe("https://api.example.com")
  })

  it("rejects plain http and garbage", () => {
    expect(resolveApiUrls({ WXT_API_URL_LIVE: "http://api.example.com" }).live).toBeUndefined()
    expect(resolveApiUrls({ WXT_API_URL_LIVE: "not a url" }).live).toBeUndefined()
  })
})

describe("apiHostPermissions", () => {
  it("lists only configured origins", () => {
    expect(apiHostPermissions({ test: "https://a.example.com", live: undefined })).toEqual([
      "https://a.example.com/*",
    ])
  })
})

describe("keyEnvironment", () => {
  it("reads the marker of well-formed keys", () => {
    expect(keyEnvironment(TEST_KEY)).toBe("test")
    expect(keyEnvironment(LIVE_KEY)).toBe("live")
  })

  it("rejects malformed keys", () => {
    expect(keyEnvironment("trs_test_0123")).toBeUndefined()
    expect(keyEnvironment(`${TEST_KEY} `)).toBeUndefined()
    expect(keyEnvironment(TEST_KEY.replace("trs_", "sk_"))).toBeUndefined()
  })

  it("shows only the non-secret prefix", () => {
    expect(keyPrefix(TEST_KEY)).toBe("trs_test_0123456789ab")
  })
})
