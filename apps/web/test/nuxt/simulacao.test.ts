// Simulation form (FE-03.1) in the Nuxt runtime, with the API composables mocked. Fictional data.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import SimulacaoPage from "../../app/pages/clientes/[id]/simulacao.vue"

const api = vi.hoisted(() => ({ get: vi.fn(), fiscalProfile: vi.fn() }))
const sim = vi.hoisted(() => ({ completeness: vi.fn(), run: vi.fn() }))
mockNuxtImport("useClients", () => () => api)
mockNuxtImport("useSimulation", () => () => sim)
const nav = vi.hoisted(() => vi.fn())
mockNuxtImport("navigateTo", () => nav)
const { ID } = vi.hoisted(() => ({ ID: "7d1f0c2a-1111-4222-8333-444455556666" }))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID }, query: {} }))
const ROUTE = `/clientes/${ID}/simulacao`

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

beforeEach(() => {
  clearNuxtData()
  for (const fn of [...Object.values(api), ...Object.values(sim), nav]) fn.mockReset()
  api.get.mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  api.fiscalProfile.mockResolvedValue({ clientId: ID, version: 5 })
  sim.completeness.mockResolvedValue({ complete: true, needs: {} })
  sim.run.mockResolvedValue({ id: "s1", status: "done", createdAt: "2026-12-04T00:00:00Z" })
})

describe("simulation form", () => {
  it("sends the simulation request and opens its result", async () => {
    const w = await mountSuspended(SimulacaoPage, { route: ROUTE })
    expect(w.find("#simulation-incomplete").exists()).toBe(false)
    await w.find("form").trigger("submit")
    await settle()
    expect(sim.run).toHaveBeenCalledWith(ID, {
      profileVersion: 5,
      scenarios: ["simples_nacional", "simples_hybrid", "lucro_presumido", "lucro_real"],
      fromYear: 2026,
      toYear: 2033,
      label: null,
    })
    expect(nav).toHaveBeenCalledWith(`/clientes/${ID}/simulacoes/s1`)
  })

  it("blocks an incomplete profile and lists the steps to finish", async () => {
    sim.completeness.mockResolvedValue({
      complete: false,
      needs: { currentTaxes: [{ field: "revenue12m", problem: "missing" }] },
    })
    const w = await mountSuspended(SimulacaoPage, { route: ROUTE })
    expect(w.find("#simulation-incomplete").exists()).toBe(true)
    expect(w.find('button[type="submit"]').attributes("disabled")).toBeDefined()
    await w.find("form").trigger("submit")
    await settle()
    expect(sim.run).not.toHaveBeenCalled()
  })

  it("explains that simulation is unavailable when the API answers 404", async () => {
    sim.run.mockRejectedValue({ status: 404 })
    const w = await mountSuspended(SimulacaoPage, { route: ROUTE })
    await w.find("form").trigger("submit")
    await settle()
    expect(w.text()).toContain("A simulação ainda não está disponível.")
  })
})
