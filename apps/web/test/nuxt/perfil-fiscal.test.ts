// Fiscal profile wizard (FE-02.3) in the Nuxt runtime, with the API composable mocked. Fictional data.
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
const REAL: FiscalProfile = {
  clientId: ID,
  version: 3,
  regime: "lucro_real",
  regimeHint: null,
  regimeConfirmed: true,
  simplesAnnex: null,
  rbt12: null,
  mainCnae: "6201501",
  secondaryCnaes: [],
  uf: "SP",
  municipalityCode: "3550308",
  revenue12m: "1000000.00",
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
  issRate: null,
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
  api.fiscalProfile.mockResolvedValue(REAL)
  api.saveFiscalProfile.mockImplementation((_id: string, body: object, version: number) =>
    Promise.resolve({ ...REAL, ...body, version: version + 1 }),
  )
})

describe("fiscal profile wizard", () => {
  it("resumes Lucro Real at the profit step and saves a loss as decimal text", async () => {
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    expect(w.find("#fiscal-step-title").text()).toContain("Lucro e ajustes")
    await w.find('input[name="accountingProfit12m"]').setValue("-1.234,56")
    await w.find('input[name="irpjAdditions12m"]').setValue("10,00")
    await w.find("form").trigger("submit")
    await settle()
    expect(api.saveFiscalProfile).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        accountingProfit12m: "-1234.56",
        irpjAdditions12m: "10.00",
        cprbOption: null,
      }),
      3,
    )
    expect(w.find("#fiscal-step-title").text()).toContain("Folha de pagamento")
    expect(w.find('input[name="fap"]').exists()).toBe(true)
  })

  it("blocks a FAP outside 0,5 to 2 before calling the API", async () => {
    api.fiscalProfile.mockResolvedValue({ ...REAL, accountingProfit12m: "0.00" })
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    await w.find('input[name="fap"]').setValue("2,5")
    await w.find("form").trigger("submit")
    await settle()
    expect(w.text()).toContain("O FAP fica entre 0,5 e 2.")
    expect(api.saveFiscalProfile).not.toHaveBeenCalled()
  })

  it("asks Lucro Presumido for the presumption activity and skips the profit step", async () => {
    api.fiscalProfile.mockResolvedValue({ ...REAL, regime: "lucro_presumido" })
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    expect(w.find("#fiscal-step-title").text()).toContain("Atividade e localização")
    expect(w.text()).toContain("Atividade para presunção do lucro")
    expect(w.text()).not.toContain("Lucro e ajustes")
  })

  it("saves the municipal ISS rate and blocks a rate outside 2 % to 5 %", async () => {
    api.fiscalProfile.mockResolvedValue({ ...REAL, regime: "lucro_presumido" })
    const w = await mountSuspended(PerfilFiscalPage, { route: ROUTE })
    await w.find('input[name="issRate"]').setValue("5,5")
    await w.find("form").trigger("submit")
    await settle()
    expect(w.text()).toContain("A alíquota de ISS fica entre 2% e 5%.")
    expect(api.saveFiscalProfile).not.toHaveBeenCalled()
    await w.find('input[name="issRate"]').setValue("2,5")
    await w.find("form").trigger("submit")
    await settle()
    expect(api.saveFiscalProfile).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({ issRate: "2.5" }),
      3,
    )
  })
})
