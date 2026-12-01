// Framework-agnostic ECharts option builder (no Astro/DOM imports), reusable from vue-echarts.
import type { EChartsCoreOption } from "echarts/core"
import { formatarCompacto, formatarValor, type FormatoValor } from "./formato"

export interface SerieGrafico {
  nome: string
  /** null leaves a gap (e.g. forecast days in the realised series). */
  valores: (number | null)[]
}

export interface ConfigGrafico {
  tipo: "linha" | "barras"
  categorias: string[]
  series: SerieGrafico[]
  formato: FormatoValor
}

export interface AmbienteGrafico {
  /** Client"s primary color (marca.cor_primaria). */
  corPrimaria: string
  /** True when the user prefers reduced motion. */
  semMovimento: boolean
  /** Width of the chart element in px; below LARGURA_ESTREITA the layout gets compact. */
  largura?: number
  /** Colours of the colour mode; TEMA_CLARO when omitted. */
  tema?: TemaGrafico
}

/** Chart colours of one colour mode (ADR 006), passed in by the page. */
export interface TemaGrafico {
  texto: string
  linha: string
  hoje: string
  dicaFundo: string
  dicaTexto: string
  /** Colour by series name, all at least 3:1 on the page of the mode. */
  series: Record<string, string>
}

/** Charts narrower than this (phones) get a bottom legend and short axis labels. */
export const LARGURA_ESTREITA = 480

export function graficoEstreito(ambiente: AmbienteGrafico): boolean {
  return (ambiente.largura ?? Infinity) < LARGURA_ESTREITA
}

// Neutral grays after the client"s primary color, for series without an Aurora color.
export const CINZAS = ["#6b7280", "#9ca3af", "#374151"]

/** Aurora series colors by series name (not position), all at least 3:1 on the page. */
export const CORES_SERIE: Record<string, string> = {
  Receita: "#0e8f6e", // mint-600
  Despesa: "#ea580c", // ember-600
  Resultado: "#6d4aff", // iris-500
  Realizado: "#6d4aff", // iris-500
  Previsto: "#1f6fd1", // azure-600
}

export const TEMA_CLARO: TemaGrafico = {
  texto: "#62628a", // dusk-500
  linha: "rgba(98,98,138,.18)",
  hoje: "#9494b8", // dusk-400
  dicaFundo: "#fff",
  dicaTexto: "#1c1b3a",
  series: CORES_SERIE,
}

/** Dark mode: the accents at their 400 shades on the night page (ADR 006 dark proposal). */
export const TEMA_ESCURO: TemaGrafico = {
  texto: "#9494b8",
  linha: "rgba(148,148,184,.22)",
  hoje: "#62628a",
  dicaFundo: "#1c1b3a",
  dicaTexto: "#dcdcee",
  series: {
    Receita: "#2dd4a7",
    Despesa: "#fb923c",
    Resultado: "#9a7dff",
    Realizado: "#9a7dff",
    Previsto: "#5cb6ff",
  },
}

/** Page background stops of each colour mode (ADR 006); the brand colour must pass on all. */
export const FUNDOS_PAGINA = {
  claro: ["#eef0ff", "#f1f7ff", "#e8fbf4"],
  escuro: ["#221956", "#0d0b26", "#112335"],
} as const
/** WCAG 1.4.11: graphical objects need 3:1 against what is next to them. */
export const CONTRASTE_MINIMO_GRAFICO = 3

const HEX = /^#[0-9a-f]{6}$/i

function luminancia(hex: string): number {
  const canal = (i: number) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5)
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contraste(a: string, b: string): number {
  const [la, lb] = [luminancia(a), luminancia(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * Theme of a colour mode with the office brand colour as the main colour (Resultado and the
 * realised cash line). The Aurora colour is kept when the brand colour is missing, invalid or
 * below 3:1 against any stop of the page background of that mode (decided 2026-12-01).
 */
export function temaGrafico(escuro: boolean, corMarca?: string | null): TemaGrafico {
  const base = escuro ? TEMA_ESCURO : TEMA_CLARO
  if (!corMarca || !HEX.test(corMarca)) return base
  const fundos = FUNDOS_PAGINA[escuro ? "escuro" : "claro"]
  if (fundos.some((fundo) => contraste(corMarca, fundo) < CONTRASTE_MINIMO_GRAFICO)) return base
  return { ...base, series: { ...base.series, Resultado: corMarca, Realizado: corMarca } }
}

/** Fill from 18% to transparent of the main colour, under the realised cash line only. */
function areaRealizado(cor: string) {
  const hex = HEX.test(cor) ? cor : "#6d4aff"
  return {
    color: {
      type: "linear",
      x: 0,
      y: 0,
      x2: 0,
      y2: 1,
      colorStops: [
        { offset: 0, color: `${hex}2e` },
        { offset: 1, color: `${hex}00` },
      ],
    },
  }
}

function estiloSerie(
  serie: SerieGrafico,
  tipo: ConfigGrafico["tipo"],
  estreito: boolean,
  tema: TemaGrafico,
): Record<string, unknown> {
  const cor = tema.series[serie.nome]
  const corItem = cor ? { color: cor } : {}
  if (tipo === "barras") {
    return {
      itemStyle: { ...corItem, borderRadius: [6, 6, 0, 0] },
      barMaxWidth: 18,
      // Thin bars on phones: less space between groups so 12 x 3 bars stay readable.
      ...(estreito && { barCategoryGap: "30%", barGap: "10%" }),
    }
  }
  return {
    ...(cor && { itemStyle: corItem }),
    smooth: true,
    symbol: "none",
    lineStyle: { ...corItem, width: 2.5, ...(serie.nome === "Previsto" && { type: "dashed" }) },
    ...(serie.nome === "Realizado" && cor && { areaStyle: areaRealizado(cor) }),
  }
}

/** Dashed vertical "Hoje" line on the reference day, where realised turns into forecast. */
function marcaHoje(config: ConfigGrafico, tema: TemaGrafico): Record<string, unknown> | undefined {
  const ref = indiceReferencia(config)
  const temPrevisto = config.series.some((serie) => serie.nome === "Previsto")
  if (config.tipo !== "linha" || !temPrevisto || ref < 0) return undefined
  if (ref >= config.categorias.length - 1) return undefined
  return {
    silent: true,
    symbol: "none",
    lineStyle: { color: tema.hoje, type: "dashed", width: 1 },
    label: { formatter: "Hoje", position: "insideEndTop", color: tema.texto },
    data: [{ xAxis: config.categorias[ref] }],
  }
}

interface TamanhoDica {
  contentSize: number[]
  viewSize: number[]
}

/** Tooltip position pinned to the top of the chart and kept inside it horizontally (phones). */
export function dicaNoTopo(ponto: number[], tamanho: TamanhoDica): number[] {
  const limite = (tamanho.viewSize[0] ?? 0) - (tamanho.contentSize[0] ?? 0)
  return [Math.max(0, Math.min(ponto[0] ?? 0, limite)), 8]
}

/** Month labels on narrow bar charts drop the year: "jan/26" -> "jan". */
function rotuloEixoX(config: ConfigGrafico, estreito: boolean) {
  if (!estreito || config.tipo !== "barras" || config.categorias.length <= 6) return undefined
  return (valor: string) => valor.split("/")[0] ?? valor
}

export function montarOpcaoGrafico(
  config: ConfigGrafico,
  ambiente: AmbienteGrafico,
): EChartsCoreOption {
  const formatar = (valor: unknown) => formatarValor(Number(valor), config.formato)
  const estreito = graficoEstreito(ambiente)
  const legenda = config.series.length > 1
  const tema = ambiente.tema ?? TEMA_CLARO
  const marca = marcaHoje(config, tema)
  const rotuloX = rotuloEixoX(config, estreito)
  return {
    animation: !ambiente.semMovimento,
    color: [ambiente.corPrimaria, ...CINZAS],
    // Chart text does not reliably inherit the page font, so it is named explicitly.
    textStyle: { fontFamily: "Outfit Variable, sans-serif" },
    grid: {
      left: 8,
      right: 8,
      top: estreito ? 12 : 32,
      bottom: estreito && legenda ? 36 : 8,
      containLabel: true,
    },
    legend: {
      show: legenda,
      // A tap on a legend item would silently hide a series, so the legend is not a toggle.
      selectedMode: false,
      ...(estreito ? { bottom: 0, itemGap: 12 } : { top: 0 }),
      icon: "roundRect",
      itemWidth: 10,
      textStyle: { color: tema.texto },
    },
    tooltip: {
      trigger: "axis",
      triggerOn: "mousemove|click",
      confine: true,
      axisPointer: { type: "line", snap: true },
      // On phones the tooltip sits at the top, clear of the finger.
      ...(estreito && {
        position: (ponto: number[], ...resto: unknown[]) =>
          dicaNoTopo(ponto, resto[3] as TamanhoDica),
      }),
      valueFormatter: formatar,
      backgroundColor: tema.dicaFundo,
      borderColor: tema.linha,
      textStyle: { color: tema.dicaTexto },
      extraCssText: "border-radius:12px;box-shadow:0 8px 24px rgb(76 64 180 / .1)",
    },
    xAxis: {
      type: "category",
      data: config.categorias,
      axisLabel: {
        color: tema.texto,
        hideOverlap: true,
        interval: "auto",
        ...(rotuloX && { formatter: rotuloX }),
      },
      axisLine: { lineStyle: { color: tema.linha } },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value",
      // Compact axis labels ("R$ 120 mil"); the tooltip keeps the full amount.
      axisLabel: {
        formatter: (valor: number) => formatarCompacto(valor, config.formato),
        color: tema.texto,
      },
      axisLine: { show: false },
      splitLine: { lineStyle: { color: tema.linha } },
    },
    series: config.series.map((serie, i) => ({
      name: serie.nome,
      type: config.tipo === "linha" ? "line" : "bar",
      data: serie.valores,
      ...estiloSerie(serie, config.tipo, estreito, tema),
      ...(i === 0 && marca && { markLine: marca }),
    })),
  }
}

/** Keeps categories [inicio, fim) and the matching values (period filter, RF-05). */
export function recortarConfig(config: ConfigGrafico, inicio: number, fim: number): ConfigGrafico {
  return {
    ...config,
    categorias: config.categorias.slice(inicio, fim),
    series: config.series.map((serie) => ({ ...serie, valores: serie.valores.slice(inicio, fim) })),
  }
}

/**
 * Index of the reference day in a cash-flow config: the last realised value, or the day before the
 * first forecast value when the realised series is off. -1 when neither series has data.
 */
export function indiceReferencia(config: ConfigGrafico): number {
  const valores = (nome: string) => config.series.find((serie) => serie.nome === nome)?.valores
  const realizado = valores("Realizado") ?? []
  for (let i = realizado.length - 1; i >= 0; i--) {
    if (realizado[i] !== null) return i
  }
  const primeiro = (valores("Previsto") ?? []).findIndex((valor) => valor !== null)
  return primeiro === -1 ? -1 : primeiro - 1
}

/** Keeps the last `dias` days up to the reference date plus every forecast day; 0 keeps it all. */
export function recortarFluxo(config: ConfigGrafico, dias: number): ConfigGrafico {
  const inicio = dias ? Math.max(0, indiceReferencia(config) + 1 - dias) : 0
  return recortarConfig(config, inicio, config.categorias.length)
}
