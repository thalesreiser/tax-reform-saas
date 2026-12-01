<script setup lang="ts">
// The ECharts drawing (client-only, its own chunk through <LazyPainelGraficoCanvas>). Only the
// modules the dashboard uses are registered, to keep the bundle small (RNF-06).
import { BarChart, LineChart } from "echarts/charts"
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components"
import { use } from "echarts/core"
import { SVGRenderer } from "echarts/renderers"
import VChart from "vue-echarts"
import {
  LARGURA_ESTREITA,
  montarOpcaoGrafico,
  temaGrafico,
  type ConfigGrafico,
} from "~/utils/painel/opcoes-grafico"

use([
  BarChart,
  LineChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  SVGRenderer,
])

const props = defineProps<{ config: ConfigGrafico; corPrimaria: string | null }>()
const emit = defineEmits<{ pronto: [] }>()
// Chart colours follow the colour mode (the builder gets them instead of reading the CSS); paper is
// always the light theme.
const colorMode = useColorMode()

/** Printable width of an A4 portrait page with 12 mm margins, in CSS pixels (186 mm). */
const LARGURA_IMPRESSAO = 700

const raiz = useTemplateRef<HTMLElement>("raiz")
const grafico = useTemplateRef<InstanceType<typeof VChart>>("grafico")
const largura = ref<number>()
const semMovimento = ref(false)
const imprimindo = ref(false)

// The layout is rebuilt only when the chart crosses the narrow breakpoint, not on every resize.
const estreito = computed(() => largura.value !== undefined && largura.value < LARGURA_ESTREITA)
const opcao = computed(() =>
  montarOpcaoGrafico(props.config, {
    corPrimaria: props.corPrimaria ?? "#6d4aff",
    semMovimento: semMovimento.value,
    largura: estreito.value ? 0 : undefined,
    tema: temaGrafico(colorMode.value === "dark" && !imprimindo.value, props.corPrimaria),
  }),
)

let observador: ResizeObserver | undefined
const medir = () => (largura.value = raiz.value?.clientWidth)
// Touch tooltips stay open after a tap; hide them when the page scrolls.
const esconderDica = () => grafico.value?.dispatchAction({ type: "hideTip" })
// Print is one column on A4: lay the chart out for the page width, then restore the screen layout.
// The option is applied right away: the browser lays the page out as soon as beforeprint returns.
const antesImprimir = () => {
  imprimindo.value = true
  largura.value = LARGURA_IMPRESSAO
  grafico.value?.setOption(opcao.value, { notMerge: true })
  grafico.value?.resize({ width: LARGURA_IMPRESSAO })
}
const depoisImprimir = () => {
  imprimindo.value = false
  medir()
  grafico.value?.setOption(opcao.value, { notMerge: true })
  grafico.value?.resize()
}

onMounted(() => {
  semMovimento.value = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  medir()
  observador = new ResizeObserver(medir)
  if (raiz.value) observador.observe(raiz.value)
  window.addEventListener("scroll", esconderDica, { passive: true })
  window.addEventListener("beforeprint", antesImprimir)
  window.addEventListener("afterprint", depoisImprimir)
  emit("pronto")
})
onBeforeUnmount(() => {
  observador?.disconnect()
  window.removeEventListener("scroll", esconderDica)
  window.removeEventListener("beforeprint", antesImprimir)
  window.removeEventListener("afterprint", depoisImprimir)
})
</script>

<template>
  <div ref="raiz" class="size-full">
    <VChart
      ref="grafico"
      class="size-full"
      :option="opcao"
      :init-options="{ renderer: 'svg' }"
      :update-options="{ notMerge: true }"
      autoresize
    />
  </div>
</template>
