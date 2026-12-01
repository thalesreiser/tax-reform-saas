import assert from "node:assert/strict"
import { test } from "vitest"
import {
  CINZAS,
  CORES_SERIE,
  dicaNoTopo,
  indiceReferencia,
  montarOpcaoGrafico,
  recortarConfig,
  recortarFluxo,
  type ConfigGrafico,
} from "../../app/utils/painel/opcoes-grafico"

const config: ConfigGrafico = {
  tipo: "barras",
  categorias: ["jan", "fev"],
  series: [
    { nome: "Receita", valores: [1000, 1200] },
    { nome: "Despesa", valores: [800, 900] },
  ],
  formato: "moeda",
}

test("builds bar series with primary color first", () => {
  const opcao = montarOpcaoGrafico(config, { corPrimaria: "#123456", semMovimento: false })
  assert.deepEqual(opcao.color, ["#123456", ...CINZAS])
  assert.equal(opcao.animation, true)
  assert.deepEqual(opcao.series, [
    {
      name: "Receita",
      type: "bar",
      data: [1000, 1200],
      itemStyle: { color: CORES_SERIE.Receita, borderRadius: [6, 6, 0, 0] },
      barMaxWidth: 18,
    },
    {
      name: "Despesa",
      type: "bar",
      data: [800, 900],
      itemStyle: { color: CORES_SERIE.Despesa, borderRadius: [6, 6, 0, 0] },
      barMaxWidth: 18,
    },
  ])
  assert.equal((opcao.legend as { show: boolean }).show, true)
})

test("colors series by name: dashed forecast, area only under realised", () => {
  const opcao = montarOpcaoGrafico(
    {
      ...config,
      tipo: "linha",
      series: [
        { nome: "Realizado", valores: [1, null] },
        { nome: "Previsto", valores: [null, 2] },
        { nome: "Outra", valores: [3, 4] },
      ],
    },
    { corPrimaria: "#000", semMovimento: false },
  )
  const [realizado, previsto, outra] = opcao.series as Record<string, unknown>[]
  assert.deepEqual(realizado?.lineStyle, { color: CORES_SERIE.Realizado, width: 2.5 })
  assert.ok(realizado?.areaStyle)
  assert.deepEqual(previsto?.lineStyle, {
    color: CORES_SERIE.Previsto,
    width: 2.5,
    type: "dashed",
  })
  assert.equal(previsto?.areaStyle, undefined)
  assert.deepEqual(outra?.lineStyle, { width: 2.5 })
  assert.equal(outra?.itemStyle, undefined)
})

test("line type, reduced motion and single series hide legend", () => {
  const opcao = montarOpcaoGrafico(
    { ...config, tipo: "linha", series: [{ nome: "Receita", valores: [1, 2] }] },
    { corPrimaria: "#000", semMovimento: true },
  )
  assert.equal(opcao.animation, false)
  assert.equal((opcao.series as { type: string }[])[0]?.type, "line")
  assert.equal((opcao.legend as { show: boolean }).show, false)
})

test("formats compact axis labels in BRL and slices configs", () => {
  const opcao = montarOpcaoGrafico(config, { corPrimaria: "#000", semMovimento: false })
  const eixo = opcao.yAxis as { axisLabel: { formatter: (v: number) => string } }
  assert.equal(eixo.axisLabel.formatter(1500).replace(/\s/g, " "), "R$ 1,5 mil")
  assert.deepEqual(recortarConfig(config, 1, 2).categorias, ["fev"])
  assert.deepEqual(recortarConfig(config, 1, 2).series[1], { nome: "Despesa", valores: [900] })
})

const fluxo: ConfigGrafico = {
  tipo: "linha",
  categorias: ["01", "02", "03", "04", "05"],
  series: [
    { nome: "Realizado", valores: [1, 2, 3, null, null] },
    { nome: "Previsto", valores: [null, null, null, 4, 5] },
  ],
  formato: "moeda",
}

test("finds the reference day from realised or, without it, forecast data", () => {
  assert.equal(indiceReferencia(fluxo), 2)
  assert.equal(indiceReferencia({ ...fluxo, series: fluxo.series.slice(1) }), 2)
  assert.equal(indiceReferencia({ ...fluxo, series: [] }), -1)
})

test("cash-flow window keeps the last N realised days and every forecast day", () => {
  assert.deepEqual(recortarFluxo(fluxo, 2).categorias, ["02", "03", "04", "05"])
  assert.deepEqual(recortarFluxo(fluxo, 2).series[0]?.valores, [2, 3, null, null])
  assert.deepEqual(recortarFluxo(fluxo, 10).categorias, fluxo.categorias)
  assert.deepEqual(recortarFluxo(fluxo, 0), fluxo)
})

test("formats tooltip values in BRL", () => {
  const opcao = montarOpcaoGrafico(config, { corPrimaria: "#000", semMovimento: false })
  const dica = opcao.tooltip as { valueFormatter: (v: number) => string }
  assert.equal(dica.valueFormatter(2), "R$ 2,00")
})

test("narrow charts move the legend down and shorten month labels", () => {
  const meses = Array.from({ length: 12 }, (_, i) => `m${i}/26`)
  const doze = { ...config, categorias: meses }
  const amb = { corPrimaria: "#000", semMovimento: false }
  const estreito = montarOpcaoGrafico(doze, { ...amb, largura: 360 })
  assert.deepEqual(estreito.grid, { left: 8, right: 8, top: 12, bottom: 36, containLabel: true })
  assert.equal((estreito.legend as { bottom: number }).bottom, 0)
  assert.equal((estreito.legend as { selectedMode: boolean }).selectedMode, false)
  const eixoX = estreito.xAxis as { axisLabel: { formatter: (v: string) => string } }
  assert.equal(eixoX.axisLabel.formatter("jan/26"), "jan")
  assert.equal((estreito.series as { barGap: string }[])[0]?.barGap, "10%")
  const largo = montarOpcaoGrafico(doze, { ...amb, largura: 800 })
  assert.equal((largo.legend as { top: number }).top, 0)
  const eixoLargo = largo.xAxis as { axisLabel: { formatter?: unknown } }
  assert.equal(eixoLargo.axisLabel.formatter, undefined)
  assert.equal((largo.series as { barGap?: string }[])[0]?.barGap, undefined)
})

test("marks the reference day on the cash-flow line only", () => {
  const amb = { corPrimaria: "#000", semMovimento: false }
  const series = montarOpcaoGrafico(fluxo, amb).series as { markLine?: { data: unknown } }[]
  assert.deepEqual(series[0]?.markLine?.data, [{ xAxis: "03" }])
  assert.equal(series[1]?.markLine, undefined)
  const barras = montarOpcaoGrafico(config, amb).series as { markLine?: unknown }[]
  assert.equal(barras[0]?.markLine, undefined)
})

test("pins the tooltip to the top, inside the chart", () => {
  const tamanho = { contentSize: [120, 60], viewSize: [300, 280] }
  assert.deepEqual(dicaNoTopo([50, 200], tamanho), [50, 8])
  assert.deepEqual(dicaNoTopo([250, 200], tamanho), [180, 8])
})
