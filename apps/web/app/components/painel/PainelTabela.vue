<script setup lang="ts">
// Data table ported from painel-clientes (Tabela.astro). With `cartaoNoMobile`, rows become cards
// below `sm`; the table is still used on larger screens and in print.
import { formatarValor, type FormatoValor } from "~/utils/painel/formato"

export interface ColunaTabela {
  chave: string
  rotulo: string
  /** Numeric columns are formatted and right-aligned. */
  formato?: FormatoValor
  /** Negative amounts in ruby (colour only; the value is unchanged). */
  destacarNegativo?: boolean
  /** Text before and after the value on the mobile card, e.g. ['venc. ', ''] or ['', ' dias']. */
  noCartao?: [string, string]
}
type Linha = Record<string, string | number>

const props = defineProps<{
  legenda: string
  colunas: ColunaTabela[]
  linhas: Linha[]
  cartaoNoMobile?: boolean
}>()
const { t } = useI18n()

const SEM_DADO = "–"
const celula = (coluna: ColunaTabela, valor: string | number | undefined) =>
  typeof valor === "number" ? formatarValor(valor, coluna.formato) : (valor ?? "")
const corValor = (coluna: ColunaTabela, valor: string | number | undefined) => {
  if (valor === SEM_DADO) return "text-dimmed"
  if (coluna.destacarNegativo && typeof valor === "number" && valor < 0) return "text-ruby-700"
  return coluna.formato ? "text-highlighted" : ""
}
const titulo = computed(() => props.colunas[0])
const valor = computed(() => props.colunas.at(-1))
const detalhes = computed(() => props.colunas.slice(1, -1))
const textoCartao = (linha: Linha) =>
  detalhes.value
    .map((coluna) => {
      const [antes, depois] = coluna.noCartao ?? ["", ""]
      return `${antes}${celula(coluna, linha[coluna.chave])}${depois}`
    })
    .join(" · ")
</script>

<template>
  <ul
    v-if="cartaoNoMobile && titulo && valor"
    class="surface-glass px-4 sm:hidden print:hidden"
    :aria-label="legenda"
  >
    <li v-for="(linha, i) in linhas" :key="i" :class="['py-3', i > 0 && 'border-t border-default']">
      <div class="flex items-baseline justify-between gap-3">
        <p class="min-w-0 truncate font-medium text-highlighted">{{ linha[titulo.chave] }}</p>
        <p class="shrink-0 font-semibold text-highlighted tabular-nums">
          {{ celula(valor, linha[valor.chave]) }}
        </p>
      </div>
      <p class="mt-0.5 text-xs text-muted">{{ textoCartao(linha) }}</p>
    </li>
  </ul>
  <div
    :class="[
      'surface-glass relative overflow-hidden',
      cartaoNoMobile && 'hidden sm:block print:block',
    ]"
  >
    <div
      class="overflow-x-auto focus-visible:outline-offset-[-2px]"
      role="region"
      :aria-label="legenda"
      tabindex="0"
    >
      <table class="w-full min-w-max text-left text-sm">
        <caption class="sr-only">
          {{
            legenda
          }}
        </caption>
        <thead class="bg-iris-50/60 text-xs text-muted normal-case sm:tracking-wide sm:uppercase">
          <tr>
            <th
              v-for="(coluna, i) in colunas"
              :key="coluna.chave"
              scope="col"
              :class="[
                'px-3 py-2.5 font-semibold sm:px-4 sm:py-3',
                coluna.formato && 'text-right',
                i === 0 && 'sticky left-0 bg-iris-50 sm:static sm:bg-transparent',
              ]"
            >
              {{ coluna.rotulo }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(linha, j) in linhas"
            :key="j"
            class="border-t border-dusk-500/10 hover:bg-iris-50/40"
          >
            <td
              v-for="(coluna, i) in colunas"
              :key="coluna.chave"
              :class="[
                'px-3 py-2.5 sm:px-4 sm:py-3',
                coluna.formato && 'text-right tabular-nums',
                corValor(coluna, linha[coluna.chave]),
                i === 0 &&
                  'sticky left-0 max-w-[9rem] truncate bg-white/95 shadow-[1px_0_0_var(--ui-border)] sm:static sm:max-w-none sm:bg-transparent sm:shadow-none',
              ]"
              :title="i === 0 ? String(linha[coluna.chave] ?? '') : undefined"
            >
              <template v-if="linha[coluna.chave] === SEM_DADO">
                <span aria-hidden="true">{{ SEM_DADO }}</span>
                <span class="sr-only">{{ t("painel.semDado") }}</span>
              </template>
              <template v-else>{{ celula(coluna, linha[coluna.chave]) }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <!-- Scroll hint on narrow screens: fade on the right edge. -->
    <div
      class="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-white/90 sm:hidden"
      aria-hidden="true"
    />
  </div>
</template>
