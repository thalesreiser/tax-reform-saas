import { describe, expect, it } from "vitest"
import {
  engineErrorText,
  formatRate,
  memoryLines,
  parseMemory,
} from "../../app/utils/simulation-memory"
import { SIMULATION } from "../nuxt/fixtures/simulation-result"

describe("simulation memory", () => {
  it("reads the stored years with their lines grouped as in the breakdown", () => {
    const memory = parseMemory(SIMULATION)
    const year = memory?.scenarios[1]?.years[0]
    if (year === undefined) throw new Error("fixture has a computed year")
    expect(memoryLines(year).map((r) => `${r.group}:${r.line.tax}`)).toEqual([
      "current:PIS",
      "reform:CBS",
      "income:IRPJ",
      "income:CSLL",
      "payroll:CPP",
    ])
  })

  it("is null when the result is missing or malformed", () => {
    expect(parseMemory({ result: null })).toBeNull()
    expect(parseMemory({ result: { scenarios: "x" } })).toBeNull()
  })

  it("formats rates as text, in percent", () => {
    expect(formatRate("0.65")).toBe("0,65%")
    expect(formatRate("3")).toBe("3%")
    expect(formatRate(null)).toBe("–")
    expect(formatRate("abc")).toBe("–")
  })

  it("describes an engine error as stored", () => {
    expect(engineErrorText({ kind: "problem", status: 422, detail: "Data inválida" })).toBe(
      "problem · 422 · Data inválida",
    )
    expect(engineErrorText({ kind: "timeout" })).toBe("timeout")
  })
})
