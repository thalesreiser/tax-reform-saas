// Stored simulation as GET /v1/clients/:id/simulations/:id returns it (BE-02.4). Fictional values.
import type { SimulationDetail } from "../../../app/utils/simulation-result"

const line = (tax: string, amount: string, source: "TAX_LEGACY" | "ENGINE", inTotal = true) => ({
  tax,
  base: null,
  rate: null,
  amount,
  source,
  inTotal,
})
const fixed = {
  income: [line("IRPJ", "15000.00", "TAX_LEGACY"), line("CSLL", "10800.00", "TAX_LEGACY")],
  payroll: [line("CPP", "24000.00", "TAX_LEGACY")],
}

export const SIMULATION: SimulationDetail = {
  id: "9a8b7c6d-1111-4222-8333-444455556666",
  status: "done",
  label: "Cenário base",
  scenarios: ["simples_hybrid", "lucro_presumido"],
  fromYear: 2026,
  toYear: 2028,
  engineTags: ["regime-regular@v1.2.3"],
  ruleVersions: ["pis-cofins@2026-01-01", "transition@2026-01-01"],
  provisional: true,
  createdAt: "2026-12-04T12:00:00.000Z",
  result: {
    scenarios: [
      {
        scenario: "simples_hybrid",
        status: "pending-decision",
        years: [],
        notices: ["Cenário híbrido aguarda decisão."],
      },
      {
        scenario: "lucro_presumido",
        status: "computed",
        years: [
          {
            year: 2026,
            status: "computed",
            consumption: [
              line("PIS", "6500.00", "TAX_LEGACY"),
              line("CBS", "9000.00", "ENGINE", false),
            ],
            ...fixed,
            total: "56300.00",
            notices: [],
          },
          {
            year: 2027,
            status: "engine-error",
            consumption: [line("PIS", "0.00", "TAX_LEGACY")],
            ...fixed,
            total: "49800.00",
            notices: [],
          },
          {
            year: 2028,
            status: "computed",
            consumption: [line("CBS", "88000.10", "ENGINE"), line("IBS", "1000.00", "ENGINE")],
            ...fixed,
            total: "138800.10",
            notices: ["Alíquota de referência provisória."],
          },
        ],
      },
    ],
    notices: ["Alíquota de referência provisória."],
  },
}
