/** Value formats shared by KPI cards, charts and tables (pt-BR). */
export type FormatoValor = "moeda" | "percentual" | "numero"

const formatadores: Record<FormatoValor, Intl.NumberFormat> = {
  moeda: new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }),
  // Percentages are stored as fractions: 0.125 -> 12,5%.
  percentual: new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 }),
  numero: new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }),
}

const formatadorVariacao = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
})

const formatadorCompacto = new Intl.NumberFormat("pt-BR", {
  notation: "compact",
  maximumFractionDigits: 1,
})

/** Short value for chart axes and narrow cards, e.g. "R$ 120 mil", "-R$ 1,2 mi", "12,5%". */
export function formatarCompacto(valor: number, formato: FormatoValor = "numero"): string {
  if (formato === "percentual") return formatarValor(valor, formato)
  const numero = formatadorCompacto.format(Math.abs(valor))
  const sinal = valor < 0 ? "-" : ""
  return formato === "moeda" ? `${sinal}R$ ${numero}` : `${sinal}${numero}`
}

export function formatarValor(valor: number, formato: FormatoValor = "numero"): string {
  return formatadores[formato].format(valor)
}

/** Relative change from `anterior` to `atual`; null when there is no comparable base. */
export function calcularVariacao(atual: number, anterior: number): number | null {
  if (anterior === 0 || !Number.isFinite(anterior) || !Number.isFinite(atual)) return null
  return (atual - anterior) / Math.abs(anterior)
}

/** Signed percentage, e.g. "+12,5%". */
export function formatarVariacao(variacao: number): string {
  return formatadorVariacao.format(variacao)
}

export interface IndicadorVariacao {
  tendencia: "alta" | "baixa" | "estavel"
  avaliacao: "boa" | "ruim" | "neutra"
  /** Visible text, e.g. "+12,5%". */
  texto: string
  /** Screen-reader sentence in pt-BR. */
  descricao: string
}

/** Change indicator for a KPI vs. the previous period; null without a comparable base. */
export function indicadorVariacao(
  atual: number,
  anterior: number,
  melhorQuando: "maior" | "menor" = "maior",
): IndicadorVariacao | null {
  const variacao = calcularVariacao(atual, anterior)
  if (variacao === null) return null
  if (variacao === 0) {
    return {
      tendencia: "estavel",
      avaliacao: "neutra",
      texto: formatarVariacao(0),
      descricao: "Sem variação em relação ao período anterior",
    }
  }
  const alta = variacao > 0
  const magnitude = formatarVariacao(Math.abs(variacao)).replace("+", "")
  return {
    tendencia: alta ? "alta" : "baixa",
    avaliacao: alta === (melhorQuando === "maior") ? "boa" : "ruim",
    texto: formatarVariacao(variacao),
    descricao: `${alta ? "Aumento" : "Queda"} de ${magnitude} em relação ao período anterior`,
  }
}
