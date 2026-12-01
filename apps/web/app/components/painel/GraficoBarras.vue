<script setup lang="ts">
import type { FormatoValor } from "~/utils/painel/formato"
import type { SerieGrafico } from "~/utils/painel/opcoes-grafico"

defineProps<{
  titulo: string
  categorias: string[]
  series: SerieGrafico[]
  formato?: FormatoValor
  descricao?: string
  nota?: string
  corPrimaria?: string | null
}>()
</script>

<template>
  <PainelGrafico tipo="barras" v-bind="$props" />
</template>
