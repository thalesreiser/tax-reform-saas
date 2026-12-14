// Comparison of two stored simulations (BE-02.4). Fictional values.
import type { SimulationDetail } from "../../../app/utils/simulation-result"
import type { SimulationComparison, SimulationSummary } from "../../../app/utils/simulation-compare"
import { SIMULATION } from "./simulation-result"

const summary = ({ result: _result, ...rest }: SimulationDetail): SimulationSummary => ({
  ...rest,
  profileVersion: 1,
})

const year = (y: number, status: "computed" | "pending-decision") => ({
  year: y,
  status,
  consumption: [],
  income: [],
  payroll: [],
  total: "41000.00",
  notices: [],
})

export const SIMPLES: SimulationDetail = {
  ...SIMULATION,
  id: "1b2c3d4e-1111-4222-8333-444455556666",
  label: null,
  scenarios: ["simples_nacional"],
  fromYear: 2026,
  toYear: 2027,
  provisional: false,
  result: {
    scenarios: [
      {
        scenario: "simples_nacional",
        status: "computed",
        years: [year(2026, "computed"), year(2027, "pending-decision")],
      },
    ],
    notices: [],
  },
}

export const COMPARISON: SimulationComparison = {
  simulations: [summary(SIMULATION), summary(SIMPLES)],
  rows: [
    { scenario: "simples_nacional", year: 2026, totals: [null, "41000.00"] },
    { scenario: "simples_nacional", year: 2027, totals: [null, "41000.00"] },
    { scenario: "lucro_presumido", year: 2026, totals: ["56300.00", null] },
    { scenario: "lucro_presumido", year: 2027, totals: ["49800.00", null] },
    { scenario: "lucro_presumido", year: 2028, totals: ["138800.10", null] },
  ],
}
