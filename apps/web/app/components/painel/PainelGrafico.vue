<script setup lang="ts">
// Chart card ported from painel-clientes (Grafico.astro): the ECharts drawing loads client-side once
// the card nears the viewport; a visually hidden table carries the data for screen readers.
import { formatarValor, type FormatoValor } from "~/utils/painel/formato"
import { aoPrepararImpressao } from "~/utils/painel/impressao"
import type { ConfigGrafico, SerieGrafico } from "~/utils/painel/opcoes-grafico"

const props = withDefaults(
  defineProps<{
    tipo: ConfigGrafico["tipo"]
    titulo: string
    categorias: string[]
    series: SerieGrafico[]
    formato?: FormatoValor
    /** Short text summary read by screen readers instead of the drawing. */
    descricao?: string
    /** Small neutral note next to the title, e.g. the reference date. */
    nota?: string
    /** Office brand colour: main series (Resultado, Realizado); Aurora violet when absent. */
    corPrimaria?: string | null
  }>(),
  { formato: "numero", descricao: undefined, nota: undefined, corPrimaria: null },
)
const { t } = useI18n()

const config = computed<ConfigGrafico>(() => ({
  tipo: props.tipo,
  categorias: props.categorias,
  series: props.series,
  formato: props.formato,
}))
const rotulo = computed(
  () => props.descricao ?? t(`painel.grafico.${props.tipo}`, { titulo: props.titulo }),
)
const celula = (valor: number | null | undefined) =>
  valor === null || valor === undefined ? "–" : formatarValor(valor, props.formato)

// Lazy load: the ECharts chunk is fetched only when the chart gets near the viewport.
const area = useTemplateRef<HTMLElement>("area")
const visivel = ref(false)
onMounted(() => {
  if (!area.value || !("IntersectionObserver" in window)) {
    visivel.value = true
    return
  }
  const observador = new IntersectionObserver(
    (entradas) => {
      if (!entradas.some((entrada) => entrada.isIntersecting)) return
      visivel.value = true
      observador.disconnect()
    },
    { rootMargin: "200px" },
  )
  observador.observe(area.value)
  onBeforeUnmount(() => observador.disconnect())
})
// A printout needs every chart, including those still below the fold: Ctrl+P shows them on
// beforeprint; the print button also waits until each chart is drawn.
const desenhado = ref(false)
let aoDesenhar: (() => void) | undefined
function mostrar() {
  visivel.value = true
}
function preparar(): Promise<void> {
  mostrar()
  if (desenhado.value) return Promise.resolve()
  return new Promise((resolver) => (aoDesenhar = resolver))
}
function pronto() {
  desenhado.value = true
  aoDesenhar?.()
}
let cancelarPreparo = () => {}
onMounted(() => {
  window.addEventListener("beforeprint", mostrar)
  cancelarPreparo = aoPrepararImpressao(preparar)
})
onBeforeUnmount(() => {
  window.removeEventListener("beforeprint", mostrar)
  cancelarPreparo()
})
</script>

<template>
  <figure class="surface-glass motion-enter p-4 sm:p-5">
    <figcaption class="mb-3 text-base font-semibold text-highlighted">
      {{ titulo }}
      <span
        v-if="nota"
        class="mt-0.5 block text-xs font-normal text-muted sm:mt-0 sm:inline sm:before:content-['·_']"
        >{{ nota }}</span
      >
    </figcaption>
    <div ref="area" class="h-[min(20rem,60svh)] w-full sm:h-80" role="img" :aria-label="rotulo">
      <LazyPainelGraficoCanvas
        v-if="visivel"
        :config="config"
        :cor-primaria="corPrimaria"
        @pronto="pronto"
      />
    </div>
    <table class="sr-only">
      <caption>
        {{
          titulo
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col">{{ t("painel.grafico.periodo") }}</th>
          <th v-for="serie in series" :key="serie.nome" scope="col">{{ serie.nome }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(categoria, i) in categorias" :key="categoria">
          <th scope="row">{{ categoria }}</th>
          <td v-for="serie in series" :key="serie.nome">{{ celula(serie.valores[i]) }}</td>
        </tr>
      </tbody>
    </table>
  </figure>
</template>
