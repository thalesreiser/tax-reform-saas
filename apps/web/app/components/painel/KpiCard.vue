<script setup lang="ts">
// KPI card ported from painel-clientes (KpiCard.astro): glass card, or the brand surface when
// highlighted (Resultado), with the change against the previous period.
import {
  formatarCompacto,
  formatarValor,
  indicadorVariacao,
  type FormatoValor,
} from "~/utils/painel/formato"

const props = withDefaults(
  defineProps<{
    rotulo: string
    valor: number
    formato?: FormatoValor
    /** Value of the previous period; enables the change indicator. */
    anterior?: number
    /** Whether a higher value is good (receita) or bad (despesa). */
    melhorQuando?: "maior" | "menor"
    /** Small neutral note, e.g. the reference date of a snapshot card. */
    nota?: string
    /** Lead card on the brand gradient with white text (Resultado). */
    destaque?: boolean
  }>(),
  { formato: "numero", anterior: undefined, melhorQuando: "maior", nota: undefined },
)

const setas = { alta: "▲", baixa: "▼", estavel: "–" }
const indicador = computed(() =>
  props.anterior === undefined
    ? null
    : indicadorVariacao(props.valor, props.anterior, props.melhorQuando),
)
// Increases in ember, not red. On the gradient the pills sit on white for contrast.
const cores = computed(() =>
  props.destaque
    ? {
        boa: "rounded-full bg-white text-mint-700",
        ruim: "rounded-full bg-white text-ember-700",
        neutra: "rounded-full bg-white text-dusk-600",
      }
    : {
        boa: "pill-gain",
        ruim: "pill-increase",
        neutra: "rounded-full bg-dusk-100 text-dusk-600",
      },
)
const tom = computed(() =>
  props.destaque
    ? { card: "surface-brand", suave: "text-white/90", valor: "text-white" }
    : { card: "surface-glass", suave: "text-muted", valor: "text-highlighted" },
)
const completo = computed(() => formatarValor(props.valor, props.formato))
// Two cards per row on phones: long amounts switch to "R$ 1,2 mi" below `sm`.
const compacto = computed(() =>
  !props.destaque && completo.value.length > 11
    ? formatarCompacto(props.valor, props.formato)
    : null,
)
</script>

<template>
  <div :class="['motion-enter p-4 sm:p-5', tom.card, destaque && 'col-span-2 sm:col-span-1']">
    <p :class="['text-xs font-medium sm:text-sm', tom.suave]">{{ rotulo }}</p>
    <p
      :class="['mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-3xl', tom.valor]"
      :title="compacto ? completo : undefined"
    >
      <span v-if="compacto" class="sm:hidden" aria-hidden="true">{{ compacto }}</span>
      <span :class="compacto ? 'sr-only sm:not-sr-only' : undefined">{{ completo }}</span>
    </p>
    <p
      v-if="indicador"
      :class="[
        'mt-2 inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium tabular-nums',
        cores[indicador.avaliacao],
      ]"
    >
      <span aria-hidden="true">{{ setas[indicador.tendencia] }} {{ indicador.texto }}</span>
      <span class="sr-only">{{ indicador.descricao }}</span>
    </p>
    <p v-if="nota" :class="['mt-2 text-xs', tom.suave]">{{ nota }}</p>
  </div>
</template>
