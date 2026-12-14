// Developer portal (FE-04.3): samples point at the configured API and the reference is linked.
import { mountSuspended } from "@nuxt/test-utils/runtime"
import { describe, expect, it } from "vitest"
import DesenvolvedoresPage from "../../app/pages/desenvolvedores.vue"
import { ERROR_CODES, apiBase, sdkCalculation } from "../../app/utils/developer-docs"

describe("developer portal", () => {
  it("builds the samples from the runtime API URL and links the reference", async () => {
    const base = apiBase(useRuntimeConfig().public.apiUrl)
    const page = await mountSuspended(DesenvolvedoresPage)
    expect(page.get("[data-testid=curl]").text()).toContain(`${base}/v1/calculations`)
    expect(page.get("[data-testid=sdk]").text()).toContain(`baseUrl: "${base}"`)
    expect(page.find(`a[href="${base}/docs"]`).exists()).toBe(true)
    expect(page.text()).toContain("ainda não está publicado no npm")
    for (const { code } of ERROR_CODES) expect(page.text()).toContain(code)
  })

  it("strips trailing slashes and writes the SDK sample as object keys", () => {
    expect(apiBase("https://api.example.com//")).toBe("https://api.example.com")
    expect(sdkCalculation("https://api.example.com")).toContain('ncm: "84713012"')
  })
})
