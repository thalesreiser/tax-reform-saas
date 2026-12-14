// Simulation result page (FE-03.2) in the Nuxt runtime, with the API composables mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import ResultadoPage from "../../app/pages/clientes/[id]/simulacoes/[simulationId].vue"
import { SIMULATION } from "./fixtures/simulation-result"

const api = vi.hoisted(() => ({ get: vi.fn() }))
const sim = vi.hoisted(() => ({ detail: vi.fn() }))
mockNuxtImport("useClients", () => () => api)
mockNuxtImport("useSimulation", () => () => sim)
const { ID, SIM } = vi.hoisted(() => ({
  ID: "7d1f0c2a-1111-4222-8333-444455556666",
  SIM: "9a8b7c6d-1111-4222-8333-444455556666",
}))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID, simulationId: SIM }, query: {} }))
const ROUTE = `/clientes/${ID}/simulacoes/${SIM}`
const text = (w: { text: () => string }) => w.text().replace(/\s/g, " ")

beforeEach(() => {
  clearNuxtData()
  api.get.mockReset().mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  sim.detail.mockReset().mockResolvedValue(SIMULATION)
})

describe("simulation result page", () => {
  it("labels the estimate and shows notices and versions", async () => {
    const w = await mountSuspended(ResultadoPage, { route: ROUTE })
    expect(sim.detail).toHaveBeenCalledWith(ID, SIM)
    expect(w.find("#simulation-provisional").exists()).toBe(true)
    expect(w.find("#simulation-notices").text()).toContain("Cenário híbrido aguarda decisão.")
    const versions = w.find("#simulation-versions").text()
    expect(versions).toContain("regime-regular@v1.2.3")
    expect(versions).toContain("transition@2026-01-01")
  })

  it("breaks each year down by tax and never shows a number for blocked years", async () => {
    const w = await mountSuspended(ResultadoPage, { route: ROUTE })
    // The calculation memory (FE-03.5) has tables of its own.
    const tables = w
      .findAll("table:not(.sr-only)")
      .filter((t) => t.element.closest("#simulation-memory") === null)
    expect(tables).toHaveLength(2)
    const presumido = tables[1]
    expect(presumido && text(presumido)).toContain("IRPJ e CSLL")
    expect(presumido && text(presumido)).toContain("R$ 138.800,10")
    expect(presumido?.find('[data-status="engine-error"]').text()).toBe("Erro no cálculo")
    expect(presumido?.find('[data-status="engine-error"]').text()).not.toContain("R$")
    expect(presumido && text(presumido)).not.toContain("49.800")
    const hybrid = tables[0]
    expect(hybrid?.findAll('[data-status="pending-decision"]')).toHaveLength(3)
  })

  it("has a data table alternative for the chart", async () => {
    const w = await mountSuspended(ResultadoPage, { route: ROUTE })
    const alt = w.find("table.sr-only")
    expect(alt.text()).toContain("Lucro Presumido")
    expect(alt.text().replace(/\s/g, " ")).toContain("R$ 56.300,00")
  })

  it("explains a failed simulation without a breakdown", async () => {
    sim.detail.mockResolvedValue({ ...SIMULATION, status: "failed", result: null })
    const w = await mountSuspended(ResultadoPage, { route: ROUTE })
    expect(w.find("#simulation-failed").exists()).toBe(true)
    expect(w.findAll("table")).toHaveLength(0)
  })
})
