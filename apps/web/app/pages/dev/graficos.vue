<script setup lang="ts">
// Dev-only showcase of the financial dashboard components (PNL-03.1) with fictional data, for the PR
// preview. Not linked from the navigation and not indexed; the real page is PNL-03.2.
import type { ColunaTabela } from "~/components/painel/Tabela.vue"

useHead({ title: "Componentes do painel" })
useSeoMeta({ robots: "noindex, nofollow" })

const meses = ["jan/26", "fev/26", "mar/26", "abr/26", "mai/26", "jun/26"]
const mensal = [
  { nome: "Receita", valores: [182000, 175500, 198300, 204100, 190800, 215400] },
  { nome: "Despesa", valores: [141200, 150900, 147600, 162300, 171000, 158700] },
  { nome: "Resultado", valores: [40800, 24600, 50700, 41800, 19800, 56700] },
]
const dias = Array.from({ length: 14 }, (_, i) => `${String(i + 1).padStart(2, "0")}/06`)
const fluxo = [
  {
    nome: "Realizado",
    valores: [52, 55, 49, 61, 66, 63, 70, 74, null, null, null, null, null, null].map((v) =>
      v === null ? null : v * 1000,
    ),
  },
  {
    nome: "Previsto",
    valores: [null, null, null, null, null, null, null, 74, 71, 78, 83, 80, 88, 91].map((v) =>
      v === null ? null : v * 1000,
    ),
  },
]
const colunas: ColunaTabela[] = [
  { chave: "cliente", rotulo: "Cliente" },
  { chave: "vencimento", rotulo: "Vencimento", noCartao: ["venc. ", ""] },
  { chave: "atraso", rotulo: "Dias em atraso", formato: "numero", noCartao: ["", " dias"] },
  { chave: "valor", rotulo: "Valor", formato: "moeda", destacarNegativo: true },
]
const linhas = [
  { cliente: "Padaria Exemplo Ltda", vencimento: "05/06/2026", atraso: 25, valor: 4820.5 },
  { cliente: "Oficina Fictícia ME", vencimento: "12/06/2026", atraso: 18, valor: 12340 },
  { cliente: "Loja Teste S.A.", vencimento: "20/06/2026", atraso: "–", valor: -310.9 },
]
</script>

<template>
  <main class="mx-auto max-w-6xl space-y-6 px-4 py-8">
    <h1 class="text-2xl font-semibold text-highlighted">Componentes do painel (dados fictícios)</h1>
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
      <PainelKpiCard rotulo="Receita" :valor="215400" :anterior="190800" formato="moeda" />
      <PainelKpiCard
        rotulo="Despesa"
        :valor="158700"
        :anterior="171000"
        formato="moeda"
        melhor-quando="menor"
      />
      <PainelKpiCard
        rotulo="Resultado"
        :valor="56700"
        :anterior="19800"
        formato="moeda"
        destaque
      />
      <PainelKpiCard rotulo="Saldo em caixa" :valor="1234567.89" formato="moeda" nota="em 08/06" />
    </div>
    <PainelGraficoBarras
      titulo="Receita, despesa e resultado"
      :categorias="meses"
      :series="mensal"
      formato="moeda"
    />
    <PainelGraficoLinha
      titulo="Fluxo de caixa"
      nota="atualizado em 08/06"
      :categorias="dias"
      :series="fluxo"
      formato="moeda"
    />
    <PainelTabela
      legenda="Contas a receber em atraso"
      :colunas="colunas"
      :linhas="linhas"
      cartao-no-mobile
    />
  </main>
</template>
