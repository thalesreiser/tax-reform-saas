// Client financial dashboard page (PNL-03.2) in the Nuxt runtime, with the API composables mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import { nextTick, ref } from "vue"
import PainelPage from "../../app/pages/clientes/[id]/painel.vue"
import { FINANCEIRO } from "./fixtures/financeiro"

const api = vi.hoisted(() => ({ get: vi.fn(), dashboard: vi.fn(), dashboardMapping: vi.fn() }))
const office = vi.hoisted(() => ({ get: vi.fn() }))
mockNuxtImport("useClients", () => () => api)
mockNuxtImport("useOfficeSettings", () => () => office)
const escritorio = { data: ref({ name: "Escritório Exemplo" }) }
mockNuxtImport("useOffice", () => () => Promise.resolve(escritorio))

const ROUTE = "/clientes/7d1f0c2a-1111-4222-8333-444455556666/painel"

beforeEach(() => {
  clearNuxtData()
  for (const fn of [...Object.values(api), office.get]) fn.mockReset()
  api.get.mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  api.dashboardMapping.mockResolvedValue({ config: null })
  office.get.mockResolvedValue({ brandColor: "#0a7f5a" })
})

const texto = (w: { text: () => string }) => w.text().replace(/\s/g, " ")

describe("client dashboard page", () => {
  it("shows the KPI cards with Resultado highlighted, the charts and the tables", async () => {
    api.dashboard.mockResolvedValue(FINANCEIRO)
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find("h1").text()).toBe("Empresa Fictícia de Testes Ltda")
    expect(page.find(".surface-brand").text()).toContain("Resultado do mês")
    expect(texto(page.find(".surface-brand"))).toContain("R$ 500,00")
    expect(page.findAll("figure")).toHaveLength(2)
    expect(page.text()).toContain("Período do gráfico")
    expect(page.text()).toContain("Período do fluxo")
    expect(page.text()).toContain("posição em 31/10")
    expect(page.text()).toContain("Fornecedor Exemplo Ltda")
    expect(page.text()).toContain("Nenhuma conta vencida.")
    expect(page.text()).toContain("Mesmo mês do ano anterior (out/25)")
    expect(page.text()).toContain("Imprimir")
  })

  it("prints a header with the office, the filters in use and the generation time", async () => {
    api.dashboard.mockResolvedValue(FINANCEIRO)
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    const cabecalho = page.find("header")
    expect(cabecalho.classes()).toContain("print:block")
    expect(cabecalho.text()).toContain("Escritório Exemplo")
    expect(texto(cabecalho)).toContain("Período do gráfico: Tudo")
    expect(cabecalho.text()).not.toContain("Gerado em")
    window.dispatchEvent(new Event("beforeprint"))
    await nextTick()
    expect(page.find("header").text()).toMatch(/Gerado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/)
    window.dispatchEvent(new Event("afterprint"))
  })

  it("shows no notice while the data is fresh", async () => {
    api.dashboard.mockResolvedValue(FINANCEIRO)
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find('[role="status"]').exists()).toBe(false)
    expect(page.find('[role="alert"]').exists()).toBe(false)
    expect(page.text()).toContain("Última atualização:")
  })

  it("shows a status notice when the data is stale", async () => {
    const meta = { ...FINANCEIRO.meta, desatualizado: true }
    api.dashboard.mockResolvedValue({ ...FINANCEIRO, meta })
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find('[role="status"]').text()).toContain("lançamentos mais recentes")
    expect(page.find('[role="alert"]').exists()).toBe(false)
  })

  it("shows a status notice when the last refresh failed", async () => {
    const meta = { ...FINANCEIRO.meta, ultima_execucao: "failed" as const }
    api.dashboard.mockResolvedValue({ ...FINANCEIRO, meta })
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find('[role="status"]').text()).toContain("não foi concluída")
    expect(page.findAll("figure")).toHaveLength(2)
  })

  it("hides sections the mapping turns off", async () => {
    api.dashboard.mockResolvedValue(FINANCEIRO)
    api.dashboardMapping.mockResolvedValue({ config: { kpis_ativos: ["receita", "despesa"] } })
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find(".surface-brand").exists()).toBe(false)
    expect(page.findAll("figure")).toHaveLength(0)
    expect(page.text()).not.toContain("Comparativo")
  })

  it("shows the empty state before the first load", async () => {
    api.dashboard.mockResolvedValue(null)
    const page = await mountSuspended(PainelPage, { route: ROUTE })
    expect(page.find("h1").text()).toBe("Painel financeiro ainda sem dados")
    expect(page.find("form").exists()).toBe(false)
  })
})
