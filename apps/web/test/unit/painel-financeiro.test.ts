import assert from "node:assert/strict"
import { test } from "vitest"
import {
  comparativoDoMes,
  janelasFluxo,
  montarKpis,
  notaPosicao,
  rotuloDia,
  rotuloMes,
  saldoPrevisto,
  seriesFluxoCaixa,
} from "../../app/utils/painel/financeiro"
import {
  contraste,
  TEMA_CLARO,
  TEMA_ESCURO,
  temaGrafico,
} from "../../app/utils/painel/opcoes-grafico"
import { FINANCEIRO } from "../nuxt/fixtures/financeiro"

// Echoes the key and parameters, so the tests check which message is used.
const t = (key: string, named?: Record<string, unknown>) =>
  named ? `${key} ${JSON.stringify(named)}` : key

test("formats months and days in pt-BR", () => {
  assert.equal(rotuloMes("2026-10"), "out/26")
  assert.equal(rotuloDia("2026-10-31"), "31/10/2026")
  assert.equal(rotuloDia("2026-10-31", false), "31/10")
  assert.equal(notaPosicao(FINANCEIRO, t), 'painel.financeiro.posicao {"dia":"31/10"}')
})

test("builds the KPI row in order, filtered by the active KPIs", () => {
  const kpis = montarKpis(FINANCEIRO, ["contas_pagar_vencidas", "resultado", "receita"], t)
  assert.deepEqual(
    kpis.map((k) => k.chave),
    ["receita", "resultado", "contas_pagar_vencidas"],
  )
  assert.equal(kpis[1]?.valor, 500)
  assert.equal(kpis[1]?.anterior, 200)
  assert.equal(kpis[2]?.nota, 'painel.financeiro.posicao {"dia":"31/10"}')
})

test("KPIs and comparison follow the chosen month, zero-filled when missing", () => {
  const [receita] = montarKpis(FINANCEIRO, ["receita"], t, "2026-09")
  assert.equal(receita?.valor, 1000)
  assert.equal(receita?.anterior, 0)
  const blocos = comparativoDoMes(FINANCEIRO, "2026-09")
  assert.deepEqual(blocos.mes_anterior, { mes: "2026-08", receita: 0, despesa: 0, resultado: 0 })
  assert.equal(comparativoDoMes(FINANCEIRO, "2026-10"), FINANCEIRO.comparativo)
})

test("cash-flow series split realised and forecast days in whole cents", () => {
  const fluxo = seriesFluxoCaixa(FINANCEIRO)
  assert.equal(fluxo.categorias[0], "01/10")
  assert.equal(fluxo.realizado[0], 50.05)
  assert.equal(fluxo.realizado.at(-1), null)
  assert.equal(fluxo.previsto.at(-1), 199.9)
  assert.equal(saldoPrevisto(FINANCEIRO), 399.8)
})

test("with an opening balance the forecast card splits into current and projected balance", () => {
  const dados = {
    ...FINANCEIRO,
    saldo: { dt_saldo: "2026-10-31", atual: 1000.1, dt_previsto: "2026-11-30", previsto: 1399.9 },
  }
  const kpis = montarKpis(dados, ["fluxo_caixa_previsto", "resultado"], t)
  assert.deepEqual(
    kpis.map((k) => [k.chave, k.rotulo, k.valor]),
    [
      ["resultado", "painel.financeiro.kpis.resultado", 500],
      ["saldo_atual", "painel.financeiro.kpis.saldoAtual", 1000.1],
      ["fluxo_caixa_previsto", 'painel.financeiro.kpis.saldoPrevistoEm {"dia":"30/11"}', 1399.9],
    ],
  )
  assert.equal(kpis[1]?.nota, 'painel.financeiro.posicao {"dia":"31/10"}')
  // Without a balance the net-only card stays.
  const [semSaldo] = montarKpis(FINANCEIRO, ["fluxo_caixa_previsto"], t)
  assert.equal(semSaldo?.valor, 399.8)
})

test("cash-flow windows keep only what the data covers", () => {
  assert.deepEqual(
    janelasFluxo(31).map(([chave]) => chave),
    ["ultimos30", "proximos30", "tudo"],
  )
})

test("chart theme follows the colour mode and the office brand colour", () => {
  assert.equal(temaGrafico(false), TEMA_CLARO)
  assert.equal(temaGrafico(true, "not-a-colour"), TEMA_ESCURO)
  const tema = temaGrafico(true, "#0a7f5a")
  assert.equal(tema.series.Resultado, "#0a7f5a")
  assert.equal(tema.series.Realizado, "#0a7f5a")
  assert.equal(tema.series.Receita, TEMA_ESCURO.series.Receita)
  assert.equal(tema.texto, TEMA_ESCURO.texto)
})

test("brand colour below 3:1 on the page of the mode falls back to Aurora", () => {
  assert.ok(Math.abs(contraste("#ffffff", "#000000") - 21) < 1e-9)
  // Light yellow: invisible on the light page, fine on the dark one.
  assert.equal(temaGrafico(false, "#fde68a"), TEMA_CLARO)
  assert.equal(temaGrafico(true, "#fde68a").series.Resultado, "#fde68a")
  // Navy: fine on the light page, invisible on the dark one.
  assert.equal(temaGrafico(false, "#1e3a8a").series.Realizado, "#1e3a8a")
  assert.equal(temaGrafico(true, "#1e3a8a"), TEMA_ESCURO)
})
