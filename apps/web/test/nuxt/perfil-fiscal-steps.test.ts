// Fiscal profile wizard step list (FE-02.3) in the Nuxt runtime, with the API composable mocked. Fictional data.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import PerfilFiscalPage from "../../app/pages/clientes/[id]/perfil-fiscal.vue"
import type { FiscalProfile } from "../../app/utils/fiscal-profile"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  fiscalProfile: vi.fn(),
  saveFiscalProfile: vi.fn(),
}))
mockNuxtImport("useClients", () => () => api)
const { ID } = vi.hoisted(() => ({ ID: "7d1f0c2a-1111-4222-8333-444455556666" }))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID }, query: {} }))

const ROUTE = `/clientes/${ID}/perfil-fiscal`
const EMPTY: FiscalProfile = {
  clientId: ID,
  version: 0,
  regime: null,
  regimeHint: "simples_nacional",
  regimeConfirmed: false,
  simplesAnnex: null,
  rbt12: null,
  mainCnae: "6201501",
  secondaryCnaes: [],
  uf: "SP",
  municipalityCode: "3550308",
  revenue12m: null,
  payroll12m: null,
  salesMix: [],
  creditablePurchases: [],
  proLabore12m: null,
  individualContributors12m: null,
  ratPercent: null,
  fap: null,
  fpasCode: null,
  cprbOption: null,
  presumptionActivity: null,
  accountingProfit12m: null,
  irpjAdditions12m: null,
  irpjExclusions12m: null,
  irpjPriorLosses: null,
  csllAdditions12m: null,
  csllExclusions12m: null,
  csllPriorLosses: null,
  stProducts: [],
  stateBenefits: [],
  updatedAt: null,
}

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

beforeEach(() => {
  clearNuxtData()
  for (const fn of Object.values(api)) fn.mockReset()
  api.get.mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  api.fiscalProfile.mockResolvedValue(EMPTY)
  api.saveFiscalProfile.mockImplementation((_id: string, body: object, version: number) =>
    Promise.resolve({ ...EMPTY, ...body, version: version + 1 }),
  )
})

const stepButtons = (w: Awaited<ReturnType<typeof mountSuspended>>) =>
  w.findAll("#fiscal-steps button")

describe("fiscal profile step list", () => {
  it("lists the following steps as disabled until a regime is chosen", async () => {
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    const buttons = stepButtons(w)
    expect(buttons).toHaveLength(4)
    expect(buttons[0]?.attributes("aria-current")).toBe("step")
    expect(buttons[0]?.attributes("disabled")).toBeUndefined()
    for (const b of buttons.slice(1)) expect(b.attributes("disabled")).toBeDefined()
    expect(w.find("#fiscal-step-title").text()).toContain("Etapa 1 de 4")
    expect(w.find('button[type="submit"]').text()).toContain("Salvar e continuar")
  })

  it("stays on the regime step when saved without a regime", async () => {
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    await w.find("form").trigger("submit")
    await settle()
    expect(api.saveFiscalProfile).toHaveBeenCalled()
    expect(w.find("#fiscal-step-title").text()).toContain("Regime tributário")
    expect(w.text()).toContain("Escolha o regime para liberar as próximas etapas.")
  })

  it("enables every step once the profile has a regime", async () => {
    api.fiscalProfile.mockResolvedValue({ ...EMPTY, regime: "lucro_presumido" })
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    for (const b of stepButtons(w)) expect(b.attributes("disabled")).toBeUndefined()
  })

  it("renders the regime confirmation as a square checkbox, not a round one", async () => {
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    const box = w.find('[role="checkbox"]')
    expect(box.exists()).toBe(true)
    expect(box.classes()).toContain("rounded-xs")
    expect(box.classes()).not.toContain("rounded-sm")
  })

  it("puts the way back to the client above the title, outside the form actions", async () => {
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    const back = w.find(`a[href="/clientes/${ID}"]`)
    expect(back.text()).toContain("Voltar para o cliente")
    expect(w.find("form").find(`a[href="/clientes/${ID}"]`).exists()).toBe(false)
  })
})
