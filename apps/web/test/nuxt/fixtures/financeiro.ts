import type { ClientDashboard } from "@trs/shared-types"

// Fictional dashboard data: invented amounts, counterparties and categories.
const dia = (n: number) => `2026-10-${String(n).padStart(2, "0")}`
const diaNov = (n: number) => `2026-11-${String(n).padStart(2, "0")}`

export const FINANCEIRO: ClientDashboard = {
  meta: {
    dt_referencia: "2026-10-31",
    dt_atualizacao: "2026-11-01T09:30:00Z",
    regime: "caixa",
    moeda: "BRL",
    ultima_execucao: "succeeded",
    desatualizado: false,
  },
  resultado_mensal: [
    { mes: "2025-10", receita: 900, despesa: 400, resultado: 500 },
    { mes: "2026-09", receita: 1000, despesa: 800, resultado: 200 },
    { mes: "2026-10", receita: 1200, despesa: 700, resultado: 500 },
  ],
  comparativo: {
    atual: { mes: "2026-10", receita: 1200, despesa: 700, resultado: 500 },
    mes_anterior: { mes: "2026-09", receita: 1000, despesa: 800, resultado: 200 },
    mesmo_mes_ano_anterior: { mes: "2025-10", receita: 900, despesa: 400, resultado: 500 },
  },
  fluxo_caixa_diario: [
    ...Array.from({ length: 31 }, (_, i) => ({
      data: dia(i + 1),
      previsao: false,
      entrada_realizada: 100.1,
      saida_realizada: 50.05,
      entrada_prevista: 0,
      saida_prevista: 0,
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      data: diaNov(i + 1),
      previsao: true,
      entrada_realizada: 0,
      saida_realizada: 0,
      entrada_prevista: 300.1,
      saida_prevista: 100.2,
    })),
  ],
  vencidos: {
    pagar: {
      quantidade: 1,
      total: 250,
      top: [
        {
          id: "P1",
          contraparte: "Fornecedor Exemplo Ltda",
          categoria: null,
          vencimento: "2026-10-01",
          dias_atraso: 30,
          valor: 250,
        },
      ],
    },
    receber: { quantidade: 0, total: 0, top: [] },
  },
  top_categorias: [
    {
      mes: "2026-10",
      receita: [{ categoria: "Vendas", valor: 1200 }],
      despesa: [{ categoria: "Aluguel", valor: 500 }],
    },
  ],
}
