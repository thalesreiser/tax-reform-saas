// "Compartilhar" action of the result page (FE-03.4) in the Nuxt runtime, API mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ShareButton from "../../app/components/simulation/ShareButton.vue"

const api = vi.hoisted(() => ({ create: vi.fn() }))
mockNuxtImport("useShareLinks", () => () => api)
const ID = "7d1f0c2a-1111-4222-8333-444455556666"
const SIM = "9a8b7c6d-1111-4222-8333-444455556666"
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE"
const writeText = vi.fn()

beforeEach(() => {
  api.create.mockReset().mockResolvedValue({
    id: "1b2c3d4e-1111-4222-8333-444455556666",
    simulationId: SIM,
    status: "active",
    createdAt: "2026-12-04T12:00:00.000Z",
    expiresAt: "2026-12-11T12:00:00.000Z",
    revokedAt: null,
    token: TOKEN,
  })
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
})

const mount = () => mountSuspended(ShareButton, { props: { clientId: ID, simulationId: SIM } })

describe("share button", () => {
  it("creates a link, copies it and shows it", async () => {
    const w = await mount()
    await w.find("#simulation-share").trigger("click")
    await flushPromises()
    expect(api.create).toHaveBeenCalledWith(ID, SIM)
    const url = `${window.location.origin}/s/${TOKEN}`
    expect(writeText).toHaveBeenCalledWith(url)
    expect(w.find<HTMLInputElement>("#simulation-share-link input").element.value).toBe(url)
    expect(w.find("#simulation-share-link").text()).toContain("Link copiado.")
  })

  it("still shows the link when the clipboard is refused", async () => {
    writeText.mockRejectedValue(new Error("denied"))
    const w = await mount()
    await w.find("#simulation-share").trigger("click")
    await flushPromises()
    expect(w.find("#simulation-share-link").text()).toContain("Copie o link acima.")
  })

  it("explains a refused link", async () => {
    api.create.mockRejectedValue(Object.assign(new Error("409"), { status: 409 }))
    const w = await mount()
    await w.find("#simulation-share").trigger("click")
    await flushPromises()
    expect(w.find('[role="alert"]').text()).toContain("não pode ser compartilhada")
    expect(w.find("#simulation-share-link").exists()).toBe(false)
  })
})
