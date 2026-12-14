// Calculation memory section of the result page (FE-03.5) in the Nuxt runtime.
import { mountSuspended } from "@nuxt/test-utils/runtime"
import { describe, expect, it } from "vitest"
import CalculationMemory from "../../app/components/simulation/CalculationMemory.vue"
import type { SimulationDetail } from "../../app/utils/simulation-result"
import { SIMULATION } from "./fixtures/simulation-result"

const line = {
  tax: "PIS",
  base: "1000000.00",
  rate: "0.65",
  amount: "6500.00",
  source: "TAX_LEGACY",
  inTotal: true,
}
const WITH_MEMORY: SimulationDetail = {
  ...SIMULATION,
  result: {
    scenarios: [
      {
        scenario: "lucro_presumido",
        status: "computed",
        years: [
          {
            year: 2026,
            status: "computed",
            consumption: [line],
            income: [],
            payroll: [],
            total: "6500.00",
            engineTag: "regime-regular@v1.2.3",
            provisional: true,
            ruleVersions: ["pis-cofins@2026-01-01"],
            notices: ["Alíquota de referência provisória."],
          },
          {
            year: 2027,
            status: "engine-error",
            consumption: [{ ...line, amount: "7777.00" }],
            income: [],
            payroll: [],
            total: "7777.00",
            engineTag: null,
            engineError: { kind: "problem", status: 422, detail: "Data fora da vigência" },
            ruleVersions: [],
            notices: [],
          },
        ],
      },
    ],
    notices: [],
  },
}

describe("calculation memory", () => {
  it("shows base, rate, amount, versions and notices of computed years", async () => {
    const w = await mountSuspended(CalculationMemory, { props: { simulation: WITH_MEMORY } })
    const year = w.find('[data-year="2026"]').text().replace(/\s/g, " ")
    expect(year).toContain("R$ 1.000.000,00")
    expect(year).toContain("0,65%")
    expect(year).toContain("R$ 6.500,00")
    expect(year).toContain("regime-regular@v1.2.3")
    expect(year).toContain("pis-cofins@2026-01-01")
    expect(year).toContain("Alíquota de referência provisória.")
  })

  it("shows the engine error of a failed year, never its amounts", async () => {
    const w = await mountSuspended(CalculationMemory, { props: { simulation: WITH_MEMORY } })
    const year = w.find('[data-year="2027"]')
    expect(year.text()).toContain("Data fora da vigência")
    expect(year.text()).not.toContain("7.777")
  })

  it("renders nothing without a readable result", async () => {
    const w = await mountSuspended(CalculationMemory, {
      props: { simulation: { ...SIMULATION, result: null } },
    })
    expect(w.find("#simulation-memory").exists()).toBe(false)
  })
})
