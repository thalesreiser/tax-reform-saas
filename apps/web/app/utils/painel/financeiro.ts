// View-model of the financial dashboard page (PNL-03.2), ported from painel-clientes
// (web/src/lib/painel-financeiro.ts). Plain functions over the API response, no Vue imports.
// Amounts are only summed for display (forecast balance, daily net cash), as in the approved demo.
import type { ClientDashboard } from "@trs/shared-types"
import type { Translate } from "../auth"
import type { FormatoValor } from "./formato"

export type DadosFinanceiro = ClientDashboard
export type KpiChave = (typeof ORDEM_KPIS)[number]

export interface KpiPainel {
  /** `saldo_atual` is the extra card shown with the opening balance (INT-01.4). */
  chave: KpiChave | "saldo_atual"
  rotulo: string
  valor: number
  formato: FormatoValor
  anterior?: number
  melhorQuando: "maior" | "menor"
  /** Small note under the value, e.g. the reference date of a snapshot card. */
  nota?: string
}

/** KPI cards in display order; other `kpis_ativos` entries are charts and tables. */
export const ORDEM_KPIS = [
  "receita",
  "despesa",
  "resultado",
  "fluxo_caixa_previsto",
  "contas_pagar_vencidas",
  "contas_receber_vencidas",
] as const

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]

/** "2026-10" -> "out/26". */
export function rotuloMes(mes: string): string {
  const [ano = "", numero = "1"] = mes.split("-")
  return `${MESES[Number(numero) - 1] ?? numero}/${ano.slice(2)}`
}

/** "2026-10-31" -> "31/10/2026" (plain days, no time zone shift). */
export function rotuloDia(dia: string, comAno = true): string {
  const [ano = "", mes = "", d = ""] = dia.split("-")
  return comAno ? `${d}/${mes}/${ano}` : `${d}/${mes}`
}

/** Refresh timestamp in Brasília time. */
export function rotuloAtualizacao(dataHora: string, fuso = "America/Sao_Paulo"): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: fuso,
  }).format(new Date(dataHora))
}

/** Net forecast cash for the forecast window (inflows minus outflows). */
export function saldoPrevisto(dados: DadosFinanceiro): number {
  const dias = dados.fluxo_caixa_diario.filter((dia) => dia.previsao)
  // Whole cents avoid float drift in the display sum.
  const centavos = dias.reduce(
    (soma, dia) =>
      soma + Math.round(dia.entrada_prevista * 100) - Math.round(dia.saida_prevista * 100),
    0,
  )
  return centavos / 100
}

/** "2026-01", -1 -> "2025-12". */
export function deslocarMes(mes: string, meses: number): string {
  const [ano = 0, numero = 1] = mes.split("-").map(Number)
  const total = ano * 12 + numero - 1 + meses
  return `${String(Math.floor(total / 12))}-${String((total % 12) + 1).padStart(2, "0")}`
}

/** Months offered by the month filter, oldest first. */
export function mesesDisponiveis(dados: DadosFinanceiro): string[] {
  return dados.resultado_mensal.map((m) => m.mes)
}

/** Reference date of the snapshot sections that ignore the month filter: "posição em 31/10". */
export function notaPosicao(dados: DadosFinanceiro, t: Translate): string {
  return t("painel.financeiro.posicao", { dia: rotuloDia(dados.meta.dt_referencia, false) })
}

function totaisConhecidos(dados: DadosFinanceiro) {
  return [...dados.resultado_mensal, ...Object.values(dados.comparativo)]
}

/** True when the month's totals are in the data (otherwise they are zero-filled). */
export function mesExportado(dados: DadosFinanceiro, mes: string): boolean {
  return totaisConhecidos(dados).some((t) => t.mes === mes)
}

/** Comparison block of any month; missing months are zero-filled, like the API. */
export function comparativoDoMes(
  dados: DadosFinanceiro,
  mes: string,
): DadosFinanceiro["comparativo"] {
  if (mes === dados.comparativo.atual.mes) return dados.comparativo
  const conhecidos = totaisConhecidos(dados)
  const totais = (m: string) =>
    conhecidos.find((t) => t.mes === m) ?? { mes: m, receita: 0, despesa: 0, resultado: 0 }
  return {
    atual: totais(mes),
    mes_anterior: totais(deslocarMes(mes, -1)),
    mesmo_mes_ano_anterior: totais(deslocarMes(mes, -12)),
  }
}

/**
 * KPI row in ORDEM_KPIS order, filtered by `kpisAtivos`. Revenue, expense and result follow the
 * chosen month; forecast and overdue cards are snapshots at the reference date. With an opening
 * balance (`dados.saldo`), the forecast card becomes "Saldo atual" + "Saldo previsto em dd/mm",
 * both computed by the API.
 */
export function montarKpis(
  dados: DadosFinanceiro,
  kpisAtivos: readonly string[],
  t: Translate,
  mes = dados.comparativo.atual.mes,
): KpiPainel[] {
  const { atual, mes_anterior: anterior } = comparativoDoMes(dados, mes)
  const { pagar, receber } = dados.vencidos
  const nDias = dados.fluxo_caixa_diario.filter((dia) => dia.previsao).length
  const posicao = notaPosicao(dados, t)
  const k = (chave: string, named?: Record<string, unknown>) =>
    t(`painel.financeiro.kpis.${chave}`, named)
  const cards: Record<KpiChave, KpiPainel> = {
    receita: {
      chave: "receita",
      rotulo: k("receita"),
      valor: atual.receita,
      formato: "moeda",
      melhorQuando: "maior",
      anterior: anterior.receita,
    },
    despesa: {
      chave: "despesa",
      rotulo: k("despesa"),
      valor: atual.despesa,
      formato: "moeda",
      melhorQuando: "menor",
      anterior: anterior.despesa,
    },
    resultado: {
      chave: "resultado",
      rotulo: k("resultado"),
      valor: atual.resultado,
      formato: "moeda",
      melhorQuando: "maior",
      anterior: anterior.resultado,
    },
    fluxo_caixa_previsto: {
      chave: "fluxo_caixa_previsto",
      rotulo: k("saldoPrevisto", { dias: nDias }),
      valor: saldoPrevisto(dados),
      formato: "moeda",
      melhorQuando: "maior",
      nota: posicao,
    },
    contas_pagar_vencidas: {
      chave: "contas_pagar_vencidas",
      rotulo: k("pagarVencidas", { n: pagar.quantidade }),
      valor: pagar.total,
      formato: "moeda",
      melhorQuando: "menor",
      nota: posicao,
    },
    contas_receber_vencidas: {
      chave: "contas_receber_vencidas",
      rotulo: k("receberVencidas", { n: receber.quantidade }),
      valor: receber.total,
      formato: "moeda",
      melhorQuando: "menor",
      nota: posicao,
    },
  }
  const saldo = dados.saldo
  const expandir = (chave: KpiChave): KpiPainel[] => {
    if (chave !== "fluxo_caixa_previsto" || !saldo) return [cards[chave]]
    const atual: KpiPainel = {
      chave: "saldo_atual",
      rotulo: k("saldoAtual"),
      valor: saldo.atual,
      formato: "moeda",
      melhorQuando: "maior",
      nota: t("painel.financeiro.posicao", { dia: rotuloDia(saldo.dt_saldo, false) }),
    }
    const previsto: KpiPainel = {
      ...cards.fluxo_caixa_previsto,
      rotulo: k("saldoPrevistoEm", { dia: rotuloDia(saldo.dt_previsto, false) }),
      valor: saldo.previsto,
    }
    return [atual, previsto]
  }
  return ORDEM_KPIS.filter((chave) => kpisAtivos.includes(chave)).flatMap(expandir)
}

const liquido = (entrada: number, saida: number) =>
  (Math.round(entrada * 100) - Math.round(saida * 100)) / 100

/** Daily net cash (inflows minus outflows): realised up to dt_referencia, then forecast. */
export function seriesFluxoCaixa(dados: DadosFinanceiro) {
  const dias = dados.fluxo_caixa_diario
  return {
    categorias: dias.map((dia) => rotuloDia(dia.data, false)),
    realizado: dias.map((dia) =>
      dia.previsao ? null : liquido(dia.entrada_realizada, dia.saida_realizada),
    ),
    previsto: dias.map((dia) =>
      dia.previsao ? liquido(dia.entrada_prevista, dia.saida_prevista) : null,
    ),
  }
}

/** "Período do gráfico": i18n key (painel.financeiro.janelas) and months, 0 keeps all. */
export const JANELAS_MENSAIS = [
  ["tudo", 0],
  ["meses12", 12],
  ["meses6", 6],
  ["meses3", 3],
] as const

/**
 * "Período do fluxo" options: i18n key and realised days kept before the reference date (every
 * forecast day stays), limited to what the data covers. Same options and values as the demo.
 */
export function janelasFluxo(diasRealizados: number) {
  return (
    [
      ["ultimos30", 30],
      ["ultimos60", 60],
      ["ultimos90", 90],
      ["proximos30", 7],
      ["tudo", 0],
    ] as const
  ).filter(([, dias]) => dias <= diasRealizados)
}
