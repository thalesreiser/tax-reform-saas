// Comparison page (FE-03.3) in the Nuxt runtime, with the API composables mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import CompararPage from "../../app/pages/clientes/[id]/simulacoes/comparar.vue"
import { COMPARISON, SIMPLES } from "./fixtures/simulation-compare"
import { SIMULATION } from "./fixtures/simulation-result"

const api = vi.hoisted(() => ({ get: vi.fn() }))
const sim = vi.hoisted(() => ({ list: vi.fn(), compare: vi.fn(), detail: vi.fn() }))
mockNuxtImport("useClients", () => () => api)
mockNuxtImport("useSimulation", () => () => sim)
const { ID } = vi.hoisted(() => ({ ID: "7d1f0c2a-1111-4222-8333-444455556666" }))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID }, query: {} }))
const ROUTE = `/clientes/${ID}/simulacoes/comparar`
const text = (w: { text: () => string }) => w.text().replace(/\s/g, " ")

beforeEach(() => {
  clearNuxtData()
  api.get.mockReset().mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  sim.list.mockReset().mockResolvedValue({ items: COMPARISON.simulations })
  sim.compare.mockReset().mockResolvedValue(COMPARISON)
  sim.detail
    .mockReset()
    .mockImplementation((_id: string, s: string) =>
      Promise.resolve(s === SIMPLES.id ? SIMPLES : SIMULATION),
    )
})

describe("simulation comparison page", () => {
  it("compares the selected simulations side by side and highlights the cheapest", async () => {
    const w = await mountSuspended(CompararPage, { route: ROUTE })
    const boxes = w.findAll('[role="checkbox"]')
    expect(boxes).toHaveLength(2)
    for (const b of boxes) await b.trigger("click")
    await w.find("form").trigger("submit")
    await flushPromises()
    expect(sim.compare).toHaveBeenCalledWith(ID, [SIMULATION.id, SIMPLES.id])
    const table = w.find("#compare-table")
    expect(table.text()).toContain("Lucro Presumido")
    expect(text(table.find('[data-cheapest="true"]'))).toContain("R$ 41.000,00")
    expect(table.find('[data-status="engine-error"]').text()).not.toContain("R$")
    expect(table.text()).not.toContain("49.800")
    expect(w.find("#compare-provisional").exists()).toBe(true)
  })

  it("says when there is nothing to compare", async () => {
    sim.list.mockResolvedValue({ items: [] })
    const w = await mountSuspended(CompararPage, { route: ROUTE })
    expect(w.find("#compare-empty").exists()).toBe(true)
  })
})
