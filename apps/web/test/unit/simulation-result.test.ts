import { describe, expect, it } from "vitest"
import {
  allNotices,
  chartSeries,
  findLine,
  formatMoney,
  groupTaxes,
  parseResult,
  rangeYears,
  scenarioYears,
} from "../../app/utils/simulation-result"
import { SIMULATION } from "../nuxt/fixtures/simulation-result"

const result = parseResult(SIMULATION)
if (result === null) throw new Error("fixture does not parse")
const [hybrid, presumido] = result.scenarios
if (hybrid === undefined || presumido === undefined) throw new Error("fixture has two scenarios")
const years = rangeYears(SIMULATION)

describe("simulation result", () => {
  it("formats decimal strings as BRL without rounding through a number", () => {
    expect(formatMoney("1234.5").replace(/\s/g, " ")).toBe("R$ 1.234,50")
    expect(formatMoney("9007199254740993.01").replace(/\s/g, " ")).toBe(
      "R$ 9.007.199.254.740.993,01",
    )
    expect(formatMoney("abc")).toBe("–")
  })

  it("rejects a stored result in an unexpected shape", () => {
    expect(parseResult({ ...SIMULATION, result: null })).toBeNull()
    expect(parseResult({ ...SIMULATION, result: { scenarios: [{}] } })).toBeNull()
  })

  it("never exposes a value for pending or failed years", () => {
    expect(years).toEqual([2026, 2027, 2028])
    expect(scenarioYears(hybrid, years).map((c) => [c.status, c.result])).toEqual([
      ["pending-decision", null],
      ["pending-decision", null],
      ["pending-decision", null],
    ])
    const cells = scenarioYears(presumido, years)
    expect(cells[1]?.status).toBe("engine-error")
    expect(cells[1]?.result).toBeNull()
    expect(chartSeries(result, years, (s) => s)).toEqual([
      { nome: "simples_hybrid", valores: [null, null, null] },
      { nome: "lucro_presumido", valores: [56300, null, 138800.1] },
    ])
  })

  it("keeps consumption apart from income and payroll taxes", () => {
    const cells = scenarioYears(presumido, years)
    expect(groupTaxes(cells, "current")).toEqual(["PIS"])
    expect(groupTaxes(cells, "reform")).toEqual(["CBS", "IBS"])
    expect(groupTaxes(cells, "income")).toEqual(["IRPJ", "CSLL"])
    expect(groupTaxes(cells, "payroll")).toEqual(["CPP"])
    expect(cells[0] && findLine(cells[0], "reform", "CBS")?.inTotal).toBe(false)
  })

  it("lists every notice once", () => {
    expect(allNotices(result)).toEqual([
      "Alíquota de referência provisória.",
      "Cenário híbrido aguarda decisão.",
    ])
  })
})
