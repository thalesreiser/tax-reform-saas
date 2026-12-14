import { describe, expect, it } from "vitest"
import { shareUrl } from "../../app/utils/share-links"

describe("shareUrl", () => {
  it("points to the public owner view", () => {
    expect(shareUrl("https://app.example", "abc_-1")).toBe("https://app.example/s/abc_-1")
  })
})
