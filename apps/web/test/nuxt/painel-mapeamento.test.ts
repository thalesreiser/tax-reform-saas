// Mapping page (PNL-03.4) in the Nuxt runtime, with the API composable mocked. Fictional data.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import MapeamentoPage from "../../app/pages/clientes/[id]/mapeamento.vue"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  dashboardMapping: vi.fn(),
  saveDashboardMapping: vi.fn(),
}))
mockNuxtImport("useClients", () => () => api)
// The page reads the client id from the route; the test router has no dynamic pages.
const { ID } = vi.hoisted(() => ({ ID: "7d1f0c2a-1111-4222-8333-444455556666" }))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID }, query: {} }))

const ROUTE = `/clientes/${ID}/mapeamento`
const EMPTY = { clientId: ID, version: 0, config: null, updatedAt: null }
const fail = (status: number) => Object.assign(new Error("failed"), { response: { status } })

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

async function fillRequired(w: {
  find: (s: string) => { setValue: (v: string) => Promise<void> }
}) {
  for (const [name, value] of Object.entries({
    dt_vencimento: "Vencimento",
    vl_lancamento: "Valor",
    tp_lancamento: "Tipo",
    nm_categoria: "Categoria",
  })) {
    await w.find(`input[name="colunas.${name}"]`).setValue(value)
  }
}

beforeEach(() => {
  clearNuxtData()
  for (const fn of Object.values(api)) fn.mockReset()
  api.get.mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  api.dashboardMapping.mockResolvedValue(EMPTY)
})

describe("mapping page", () => {
  it("shows the required column errors before calling the API", async () => {
    const w = await mountSuspended(MapeamentoPage, { route: ROUTE })
    expect(w.find("h1").text()).toBe("Mapeamento de colunas")
    await w.find("form").trigger("submit")
    await settle()
    expect(w.text()).toContain("Informe o nome da coluna.")
    expect(api.saveDashboardMapping).not.toHaveBeenCalled()
  })

  it("saves with the version read and moves focus to the notice", async () => {
    api.saveDashboardMapping.mockImplementation((_id: string, body: unknown) =>
      Promise.resolve({ ...EMPTY, version: 1, config: body }),
    )
    const w = await mountSuspended(MapeamentoPage, { route: ROUTE, attachTo: document.body })
    await fillRequired(w)
    await w.find("form").trigger("submit")
    await settle()
    expect(api.saveDashboardMapping).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({ tipo: "csv", regime: "caixa" }),
      0,
    )
    const notice = w.find("[role=status]")
    expect(notice.text()).toContain("Mapeamento salvo.")
    expect(document.activeElement).toBe(notice.element)
    w.unmount()
  })

  it("explains a conflict and reloads the current version", async () => {
    api.saveDashboardMapping.mockRejectedValue(fail(412))
    const w = await mountSuspended(MapeamentoPage, { route: ROUTE })
    await fillRequired(w)
    await w.find("form").trigger("submit")
    await settle()
    expect(w.find("[role=alert]").text()).toContain("Outra pessoa alterou este mapeamento")
    api.dashboardMapping.mockResolvedValue({ ...EMPTY, version: 2 })
    await w.find("[data-action=recarregar]").trigger("click")
    await settle()
    expect(w.find("[role=alert]").exists()).toBe(false)
    expect(w.find("[role=status]").text()).toContain("Versão atual carregada")
  })
})
