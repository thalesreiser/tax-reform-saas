// Mapping form helpers (PNL-03.4): state <-> shared schema, validation and API errors.
import { DASHBOARD_KPIS, type DashboardMapping } from "@trs/shared-types"
import { describe, expect, it } from "vitest"
import {
  corpoMapeamento,
  erroMapeamentoKey,
  estadoInicial,
  validarMapeamento,
} from "../../app/utils/painel/mapeamento"

const t = (key: string) => key
const fail = (status: number) => Object.assign(new Error("failed"), { response: { status } })
const STORED: DashboardMapping = {
  tipo: "csv",
  mapeamento_colunas: {
    dt_vencimento: "Vencimento",
    vl_lancamento: "Valor",
    tp_lancamento: "Tipo",
    nm_categoria: "Categoria",
  },
  separador: ";",
  formato_numero: "br",
  formato_data: "dd/mm/aaaa",
  regime: "competencia",
  kpis_ativos: ["receita", "despesa"],
}

describe("mapping form", () => {
  it("defaults to CSV, caixa and every KPI without a stored mapping", () => {
    const s = estadoInicial(null)
    expect(s.tipo).toBe("csv")
    expect(s.regime).toBe("caixa")
    expect(s.kpis_ativos).toEqual([...DASHBOARD_KPIS])
    expect(validarMapeamento(s, null, t).map((e) => e.name)).toEqual([
      "colunas.dt_vencimento",
      "colunas.vl_lancamento",
      "colunas.tp_lancamento",
      "colunas.nm_categoria",
    ])
  })

  it("round-trips a stored mapping, keeps the separator and drops blank optional columns", () => {
    const s = estadoInicial(STORED)
    s.colunas.nm_conta = "  "
    s.kpis_ativos = ["despesa", "receita"]
    expect(corpoMapeamento(s, STORED)).toEqual({ ...STORED, kpis_ativos: ["receita", "despesa"] })
    expect(validarMapeamento(s, STORED, t)).toEqual([])
  })

  it("sends no columns for Conta Azul and requires a KPI", () => {
    const s = estadoInicial(STORED)
    s.tipo = "contaazul"
    s.kpis_ativos = []
    expect(corpoMapeamento(s, STORED)).not.toHaveProperty("mapeamento_colunas")
    expect(validarMapeamento(s, STORED, t)).toEqual([
      { name: "kpis_ativos", message: "painel.mapeamento.erros.kpis" },
    ])
  })

  it.each([
    [fail(412), "painel.mapeamento.erros.conflito"],
    [fail(428), "painel.mapeamento.erros.conflito"],
    [fail(500), "painel.mapeamento.erros.salvar"],
    [new Error("offline"), "painel.mapeamento.erros.rede"],
  ])("maps %s to a message", (error, key) => {
    expect(erroMapeamentoKey(error, "salvar")).toBe(key)
  })
})
