// Business owner view of a shared simulation (FE-03.4) in the Nuxt runtime, API mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import SharedPage from "../../app/pages/s/[token].vue"
import { SHARED, TOKEN } from "./fixtures/shared-simulation"

const api = vi.hoisted(() => ({ get: vi.fn() }))
mockNuxtImport("useSharedSimulation", () => () => api)
const { T } = vi.hoisted(() => ({ T: "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE" }))
mockNuxtImport("useRoute", () => () => ({ params: { token: T }, query: {} }))
const ROUTE = `/s/${TOKEN}`
const text = (w: { text: () => string }) => w.text().replace(/\s/g, " ")
const notFound = () => Object.assign(new Error("404"), { status: 404 })

beforeEach(() => {
  clearNuxtData()
  api.get.mockReset().mockResolvedValue(SHARED)
})

describe("shared simulation page", () => {
  it("leads with the plain-language summary and the estimate label", async () => {
    const w = await mountSuspended(SharedPage, { route: ROUTE })
    expect(api.get).toHaveBeenCalledWith(TOKEN)
    const summary = text(w.find("#shared-summary"))
    expect(summary).toContain("Lucro Presumido tem o menor custo em todos os anos calculados")
    expect(summary).toContain("R$ 56.300,00")
    expect(w.find("#shared-provisional").exists()).toBe(true)
    expect(text(w.find("#shared-meta"))).toContain("regime-regular@v1.2.3")
  })

  it("never shows a number for pending or failed years", async () => {
    const w = await mountSuspended(SharedPage, { route: ROUTE })
    expect(text(w.find('[data-year="2027"]'))).not.toContain("R$")
    const failed = w.find('#shared-breakdown [data-status="engine-error"]')
    expect(failed.text()).toContain("Erro no cálculo")
    expect(failed.text()).not.toContain("R$")
    expect(w.findAll('#shared-breakdown [data-status="pending-decision"]')).toHaveLength(3)
    expect(text(w)).not.toContain("49.800")
  })

  it("shows a friendly notice without data for an expired or unknown link", async () => {
    api.get.mockRejectedValue(notFound())
    const w = await mountSuspended(SharedPage, { route: ROUTE })
    expect(w.find("#shared-unavailable").text()).toContain("Link indisponível")
    expect(w.find("#shared-summary").exists()).toBe(false)
    expect(w.findAll("table")).toHaveLength(0)
  })

  it("asks to retry on other errors", async () => {
    api.get.mockRejectedValue(new Error("network"))
    const w = await mountSuspended(SharedPage, { route: ROUTE })
    expect(w.find("#shared-unavailable").text()).toContain("Tente novamente")
  })
})
