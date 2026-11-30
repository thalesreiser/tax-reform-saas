// Financial dashboard components (PNL-03.1) in the Nuxt runtime, with fictional data.
import { mountSuspended } from "@nuxt/test-utils/runtime"
import { describe, expect, it } from "vitest"
import PainelGrafico from "../../app/components/painel/PainelGrafico.vue"
import PainelKpiCard from "../../app/components/painel/KpiCard.vue"
import PainelTabela from "../../app/components/painel/PainelTabela.vue"

describe("painel components", () => {
  it("shows a KPI with its change in ember when an expense grows", async () => {
    const card = await mountSuspended(PainelKpiCard, {
      props: {
        rotulo: "Despesa",
        valor: 110,
        anterior: 100,
        formato: "moeda",
        melhorQuando: "menor",
      },
    })
    expect(card.classes()).toContain("surface-glass")
    expect(card.text().replace(/\s/g, " ")).toContain("R$ 110,00")
    expect(card.find(".pill-increase").text()).toContain("+10%")
    expect(card.text()).toContain("Aumento de 10% em relação ao período anterior")
  })

  it("highlights Resultado on the brand surface, full width on phones", async () => {
    const card = await mountSuspended(PainelKpiCard, {
      props: { rotulo: "Resultado", valor: 1234567.89, formato: "moeda", destaque: true },
    })
    expect(card.classes()).toEqual(expect.arrayContaining(["surface-brand", "col-span-2"]))
    expect(card.find("[aria-hidden=true]").exists()).toBe(false)
  })

  it("shortens long amounts on phones and keeps the full value for screen readers", async () => {
    const card = await mountSuspended(PainelKpiCard, {
      props: { rotulo: "Saldo", valor: 1234567.89, formato: "moeda" },
    })
    expect(card.find(".sm\\:hidden").text().replace(/\s/g, " ")).toBe("R$ 1,2 mi")
    expect(card.find(".sr-only").text().replace(/\s/g, " ")).toBe("R$ 1.234.567,89")
  })

  it("renders a chart card with a hidden data table", async () => {
    const chart = await mountSuspended(PainelGrafico, {
      props: {
        tipo: "barras",
        titulo: "Receita",
        categorias: ["jan/26", "fev/26"],
        series: [{ nome: "Receita", valores: [1000, null] }],
        formato: "moeda",
      },
    })
    expect(chart.find("figcaption").text()).toBe("Receita")
    expect(chart.find("[role=img]").attributes("aria-label")).toBe("Gráfico de barras: Receita")
    const cells = chart.findAll("tbody td").map((td) => td.text().replace(/\s/g, " "))
    expect(cells).toEqual(["R$ 1.000,00", "–"])
  })

  it("lists rows as cards on phones and as a captioned table", async () => {
    const table = await mountSuspended(PainelTabela, {
      props: {
        legenda: "Contas em atraso",
        cartaoNoMobile: true,
        colunas: [
          { chave: "cliente", rotulo: "Cliente" },
          { chave: "atraso", rotulo: "Atraso", formato: "numero", noCartao: ["", " dias"] },
          { chave: "valor", rotulo: "Valor", formato: "moeda", destacarNegativo: true },
        ],
        linhas: [
          { cliente: "Padaria Exemplo Ltda", atraso: 12, valor: -50 },
          { cliente: "Loja Teste S.A.", atraso: "–", valor: 20 },
        ],
      },
    })
    expect(table.find("ul li").text()).toContain("12 dias")
    expect(table.find("caption").text()).toBe("Contas em atraso")
    expect(table.find("tbody td.text-ruby-700").text().replace(/\s/g, " ")).toBe("-R$ 50,00")
    expect(table.text()).toContain("sem dado")
  })
})
