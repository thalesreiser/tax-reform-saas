import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  CANONICAL_COLUMNS,
  DASHBOARD_KPIS,
  REQUIRED_COLUMNS,
  dashboardMappingJsonSchema,
  dashboardMappingSchema,
} from "../src/index.js"

const schemas = new URL("../../../pipelines/painel/schemas/", import.meta.url)
const readJson = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(name, schemas), "utf-8")) as Record<string, unknown>

describe("dashboard mapping schema", () => {
  it("matches the JSON Schema read by the Python pipeline", () => {
    // On failure, copy dashboardMappingJsonSchema() into mapeamento.schema.json.
    expect(readJson("mapeamento.schema.json")).toEqual(dashboardMappingJsonSchema())
  })

  it("agrees with the columns and KPIs of cliente.schema.json", () => {
    const cliente = readJson("cliente.schema.json") as {
      $defs: {
        kpis_financeiro: { enum: string[] }
        colunas_financeiro: { required: string[]; propertyNames: { enum: string[] } }
      }
    }
    expect(cliente.$defs.kpis_financeiro.enum).toEqual([...DASHBOARD_KPIS])
    expect(cliente.$defs.colunas_financeiro.propertyNames.enum).toEqual([...CANONICAL_COLUMNS])
    expect(cliente.$defs.colunas_financeiro.required).toEqual([...REQUIRED_COLUMNS])
  })

  it("accepts the example and fills the defaults", () => {
    const parsed = dashboardMappingSchema.parse(readJson("mapeamento.exemplo.json"))
    expect(parsed.regime).toBe("caixa")
    const contaAzul = dashboardMappingSchema.parse({ tipo: "contaazul", kpis_ativos: ["receita"] })
    expect(contaAzul).toEqual({
      tipo: "contaazul",
      kpis_ativos: ["receita"],
      formato_numero: "br",
      formato_data: "dd/mm/aaaa",
      regime: "caixa",
    })
  })

  const base = { tipo: "csv", kpis_ativos: ["receita"] }
  const twice = ["receita", "receita"]
  const columns = {
    dt_vencimento: "Vencimento",
    vl_lancamento: "Valor",
    tp_lancamento: "Tipo",
    nm_categoria: "Categoria",
  }
  it.each([
    ["a missing required column", { ...base, mapeamento_colunas: { dt_vencimento: "V" } }],
    ["an unknown column", { ...base, mapeamento_colunas: { ...columns, extra: "X" } }],
    ["an unknown source", { ...base, tipo: "pdf", mapeamento_colunas: columns }],
    ["a file source without columns", base],
    ["an unknown KPI", { ...base, mapeamento_colunas: columns, kpis_ativos: ["lucro"] }],
    ["a repeated KPI", { ...base, mapeamento_colunas: columns, kpis_ativos: twice }],
    ["no KPI", { ...base, mapeamento_colunas: columns, kpis_ativos: [] }],
    ["an unknown regime", { ...base, mapeamento_colunas: columns, regime: "misto" }],
    ["an unknown date format", { ...base, mapeamento_colunas: columns, formato_data: "dd.mm" }],
    ["an unknown field", { ...base, mapeamento_colunas: columns, extra: true }],
  ])("rejects %s", (_, input) => {
    expect(dashboardMappingSchema.safeParse(input).success).toBe(false)
  })
})
