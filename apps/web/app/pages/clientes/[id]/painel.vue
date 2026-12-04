<script setup lang="ts">
// Financial dashboard of a client (PNL-03.2), reproducing the approved painel-clientes demo:
// KPI cards, monthly result and daily cash-flow charts, comparison, overdue and category tables.
import type { ColunaTabela } from "~/components/painel/PainelTabela.vue"
import {
  comparativoDoMes,
  janelasFluxo,
  JANELAS_MENSAIS,
  mesesDisponiveis,
  mesExportado,
  montarKpis,
  notaPosicao,
  ORDEM_KPIS,
  rotuloAtualizacao,
  rotuloDia,
  rotuloMes,
  seriesFluxoCaixa,
} from "~/utils/painel/financeiro"
import { imprimirPainel, registrarImpressao, rotuloGeradoEm } from "~/utils/painel/impressao"
import {
  recortarConfig,
  recortarFluxo,
  type ConfigGrafico,
  type SerieGrafico,
} from "~/utils/painel/opcoes-grafico"

definePageMeta({ middleware: ["auth", "module-painel"], layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get, dashboard, dashboardMapping } = useClients()
const { get: officeSettings } = useOfficeSettings()
const { data: office } = await useOffice()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: dados, error } = await useAsyncData(`client-dashboard:${id}`, () => dashboard(id))
// Without a stored mapping (null) every KPI is shown; the brand colour is optional too.
const { data: kpisAtivos } = await useAsyncData(
  `client-dashboard-kpis:${id}`,
  async (): Promise<string[] | null> => {
    try {
      return (await dashboardMapping(id)).config?.kpis_ativos ?? null
    } catch {
      return null
    }
  },
)
const { data: corMarca } = await useAsyncData("office-brand-color", async () => {
  try {
    return (await officeSettings()).brandColor
  } catch {
    return null
  }
})
useHead({ title: () => `${t("painel.financeiro.titulo")} · ${client.value?.legalName ?? ""}` })

const ativo = (kpi: string) => kpisAtivos.value?.includes(kpi) ?? true
const meses = computed(() => (dados.value ? mesesDisponiveis(dados.value) : []))
const mes = ref(dados.value?.comparativo.atual.mes ?? "")
const janela = ref(0)
const janelaFluxo = ref(30)
// Phones start the monthly chart on the last 6 months (demo decision D3).
onMounted(() => {
  if (window.matchMedia("(max-width: 639px)").matches) janela.value = 6
})

// PNL-02.4: a calm notice when the last refresh failed or the data is old; nothing when fresh.
const aviso = computed(() => {
  const meta = dados.value?.meta
  if (meta?.ultima_execucao === "failed") return t("painel.financeiro.aviso.falha")
  if (meta?.desatualizado) return t("painel.financeiro.aviso.desatualizado")
  return null
})

const posicao = computed(() => (dados.value ? notaPosicao(dados.value, t) : ""))
const kpis = computed(() =>
  dados.value ? montarKpis(dados.value, kpisAtivos.value ?? ORDEM_KPIS, t, mes.value) : [],
)

const graficoMensal = computed<ConfigGrafico | null>(() => {
  if (!dados.value) return null
  const serie = dados.value.resultado_mensal
  const completo: ConfigGrafico = {
    tipo: "barras",
    categorias: serie.map((m) => rotuloMes(m.mes)),
    series: [
      { nome: "Receita", valores: serie.map((m) => m.receita) },
      { nome: "Despesa", valores: serie.map((m) => m.despesa) },
      { nome: "Resultado", valores: serie.map((m) => m.resultado) },
    ],
    formato: "moeda",
  }
  const fim = meses.value.indexOf(mes.value) + 1
  return recortarConfig(completo, janela.value ? Math.max(0, fim - janela.value) : 0, fim)
})

const fluxo = computed(() => (dados.value ? seriesFluxoCaixa(dados.value) : null))
const opcoesFluxo = computed(() =>
  janelasFluxo(fluxo.value?.realizado.filter((v) => v !== null).length ?? 0),
)
const graficoFluxo = computed<ConfigGrafico | null>(() => {
  if (!fluxo.value) return null
  const { realizado, previsto } = fluxo.value
  const series: SerieGrafico[] = []
  if (ativo("fluxo_caixa_realizado")) series.push({ nome: "Realizado", valores: realizado })
  if (ativo("fluxo_caixa_previsto")) series.push({ nome: "Previsto", valores: previsto })
  if (series.length === 0) return null
  const completo: ConfigGrafico = {
    tipo: "linha",
    categorias: fluxo.value.categorias,
    series,
    formato: "moeda",
  }
  return recortarFluxo(completo, janelaFluxo.value)
})

const SEM_DADO = "–"
const comparativo = computed(() => {
  if (!dados.value) return []
  const d = dados.value
  const blocos = comparativoDoMes(d, mes.value)
  const periodos = [
    ["", "atual"],
    ["mesAnterior", "mes_anterior"],
    ["anoAnterior", "mesmo_mes_ano_anterior"],
  ] as const
  return periodos.map(([rotulo, chave]) => {
    const { mes: m, ...totais } = blocos[chave]
    const periodo = rotulo
      ? t(`painel.financeiro.comparativo.${rotulo}`, { mes: rotuloMes(m) })
      : rotuloMes(m)
    // Months outside the data show a dash instead of a zero-filled amount.
    if (mesExportado(d, m)) return { periodo, ...totais }
    return { periodo, receita: SEM_DADO, despesa: SEM_DADO, resultado: SEM_DADO }
  })
})

const c = (chave: string) => t(`painel.financeiro.colunas.${chave}`)
const colunasComparativo = computed<ColunaTabela[]>(() => [
  { chave: "periodo", rotulo: c("periodo") },
  { chave: "receita", rotulo: c("receita"), formato: "moeda" },
  { chave: "despesa", rotulo: c("despesa"), formato: "moeda" },
  { chave: "resultado", rotulo: c("resultado"), formato: "moeda", destacarNegativo: true },
])
const colunasVencidos = computed<ColunaTabela[]>(() => [
  { chave: "contraparte", rotulo: c("contraparte") },
  { chave: "categoria", rotulo: c("categoria") },
  { chave: "vencimento", rotulo: c("vencimento"), noCartao: [t("painel.financeiro.venc"), ""] },
  {
    chave: "atraso",
    rotulo: c("atraso"),
    formato: "numero",
    noCartao: ["", t("painel.financeiro.dias")],
  },
  { chave: "valor", rotulo: c("valor"), formato: "moeda" },
])
const colunasCategorias = computed<ColunaTabela[]>(() => [
  { chave: "tipo", rotulo: c("tipo") },
  { chave: "categoria", rotulo: c("categoria") },
  { chave: "valor", rotulo: c("valor"), formato: "moeda" },
])
const vencidos = (tipo: "pagar" | "receber") =>
  (dados.value?.vencidos[tipo].top ?? []).map((v) => ({
    contraparte: v.contraparte ?? SEM_DADO,
    categoria: v.categoria ?? SEM_DADO,
    vencimento: rotuloDia(v.vencimento),
    atraso: v.dias_atraso,
    valor: v.valor,
  }))
const categorias = computed(() => {
  const doMes = dados.value?.top_categorias.find((x) => x.mes === mes.value)
  return (["receita", "despesa"] as const).flatMap((tipo) =>
    (doMes?.[tipo] ?? []).map((x) => ({ tipo: c(tipo), categoria: x.categoria, valor: x.valor })),
  )
})

const controle = "w-full sm:w-auto"
const rotuloControle = "flex flex-col gap-1 text-xs font-medium text-muted"
// Print header: the filters in use and when the printout was made (set on beforeprint, so Ctrl+P
// gets it too).
const geradoEm = ref("")
const rotuloJanela = computed(() => {
  const opcao = JANELAS_MENSAIS.find(([, v]) => v === janela.value)
  return opcao ? t(`painel.financeiro.janelas.${opcao[0]}`) : ""
})
const rotuloJanelaFluxo = computed(() => {
  const opcao = opcoesFluxo.value.find(([, v]) => v === janelaFluxo.value)
  return opcao ? t(`painel.financeiro.janelasFluxo.${opcao[0]}`) : ""
})
let pararImpressao = () => {}
onMounted(() => {
  pararImpressao = registrarImpressao(window, document.documentElement, () => {
    geradoEm.value = rotuloGeradoEm(new Date())
  })
})
onBeforeUnmount(() => pararImpressao())
const imprimir = () => imprimirPainel()
</script>

<template>
  <div class="motion-enter">
    <UButton
      :to="`/clientes/${id}`"
      color="neutral"
      variant="ghost"
      icon="i-lucide-arrow-left"
      class="-ml-2 print:hidden"
    >
      {{ client?.legalName ?? t("clients.form.back") }}
    </UButton>

    <UAlert
      v-if="error"
      role="alert"
      color="error"
      variant="subtle"
      class="mt-4"
      :description="t('painel.financeiro.erro')"
    />

    <section v-else-if="!dados" class="surface-glass mt-4 max-w-2xl p-6 sm:p-8">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t("painel.financeiro.vazio.titulo") }}
      </h1>
      <p class="mt-2 text-muted">{{ t("painel.financeiro.vazio.texto") }}</p>
    </section>

    <template v-else>
      <header class="hidden border-b border-default pb-2 text-sm text-muted print:block">
        <p v-if="office?.name" class="font-semibold text-highlighted">{{ office.name }}</p>
        <p>
          {{ t("painel.financeiro.filtros.mes") }}: {{ rotuloMes(mes) }}
          <template v-if="ativo('resultado')">
            · {{ t("painel.financeiro.filtros.grafico") }}: {{ rotuloJanela }}
          </template>
          <template v-if="graficoFluxo">
            · {{ t("painel.financeiro.filtros.fluxo") }}: {{ rotuloJanelaFluxo }}
          </template>
        </p>
        <p v-if="geradoEm">{{ t("painel.financeiro.geradoEm", { data: geradoEm }) }}</p>
      </header>

      <div class="mt-2 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted sm:text-3xl">
            {{ client?.legalName ?? t("painel.financeiro.titulo") }}
          </h1>
          <div class="mt-1 text-sm text-muted">
            <p>{{ t("painel.financeiro.referencia", { mes: rotuloMes(mes) }) }}</p>
            <p>
              {{ t("painel.financeiro.atualizacao") }}
              <time :datetime="dados.meta.dt_atualizacao">
                {{ rotuloAtualizacao(dados.meta.dt_atualizacao) }}
              </time>
            </p>
          </div>
        </div>

        <form
          class="grid grid-cols-2 items-end gap-3 text-sm sm:flex sm:flex-wrap lg:surface-glass lg:p-3 print:hidden"
          @submit.prevent
        >
          <label :class="rotuloControle">
            {{ t("painel.financeiro.filtros.mes") }}
            <USelect
              v-model="mes"
              size="xl"
              :class="controle"
              :items="meses.map((m) => ({ label: rotuloMes(m), value: m }))"
            />
          </label>
          <label v-if="ativo('resultado')" :class="rotuloControle">
            {{ t("painel.financeiro.filtros.grafico") }}
            <USelect
              v-model="janela"
              size="xl"
              :class="controle"
              :items="
                JANELAS_MENSAIS.map(([k, v]) => ({
                  label: t(`painel.financeiro.janelas.${k}`),
                  value: Number(v),
                }))
              "
            />
          </label>
          <label v-if="graficoFluxo" :class="rotuloControle">
            {{ t("painel.financeiro.filtros.fluxo") }}
            <USelect
              v-model="janelaFluxo"
              size="xl"
              :class="controle"
              :items="
                opcoesFluxo.map(([k, v]) => ({
                  label: t(`painel.financeiro.janelasFluxo.${k}`),
                  value: Number(v),
                }))
              "
            />
          </label>
          <UButton
            size="xl"
            variant="outline"
            icon="i-lucide-printer"
            class="hidden sm:inline-flex"
            @click="imprimir"
          >
            {{ t("painel.financeiro.imprimir") }}
          </UButton>
        </form>
      </div>

      <UAlert
        v-if="aviso"
        role="status"
        color="neutral"
        variant="subtle"
        icon="i-lucide-clock"
        class="mt-4"
        :description="aviso"
      />

      <section
        :aria-label="t('painel.financeiro.indicadores')"
        class="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-3"
      >
        <PainelKpiCard
          v-for="kpi in kpis"
          :key="kpi.chave"
          :rotulo="kpi.rotulo"
          :valor="kpi.valor"
          :formato="kpi.formato"
          :anterior="kpi.anterior"
          :melhor-quando="kpi.melhorQuando"
          :nota="kpi.nota"
          :destaque="kpi.chave === 'resultado'"
        />
      </section>

      <section class="mt-6 grid grid-cols-1 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-2">
        <PainelGraficoBarras
          v-if="ativo('resultado') && graficoMensal"
          :titulo="t('painel.financeiro.graficos.mensal')"
          :categorias="graficoMensal.categorias"
          :series="graficoMensal.series"
          formato="moeda"
          :cor-primaria="corMarca"
        />
        <PainelGraficoLinha
          v-if="graficoFluxo"
          :titulo="t('painel.financeiro.graficos.fluxo')"
          :categorias="graficoFluxo.categorias"
          :series="graficoFluxo.series"
          formato="moeda"
          :nota="posicao"
          :cor-primaria="corMarca"
        />
      </section>

      <div class="print:break-before-page">
        <section v-if="ativo('comparativo_ano_anterior')" class="mt-6 sm:mt-8">
          <h2 class="mb-3 text-lg font-semibold text-highlighted">
            {{ t("painel.financeiro.comparativo.titulo") }}
          </h2>
          <PainelTabela
            :legenda="t('painel.financeiro.comparativo.legenda')"
            :colunas="colunasComparativo"
            :linhas="comparativo"
          />
        </section>

        <section class="mt-6 grid grid-cols-1 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-2">
          <template v-for="tipo in ['pagar', 'receber'] as const" :key="tipo">
            <div v-if="ativo(`contas_${tipo}_vencidas`)">
              <h2 class="mb-3 text-lg font-semibold text-highlighted">
                {{ t(`painel.financeiro.vencidos.${tipo}`) }}
                <span class="text-sm font-normal text-muted">· {{ posicao }}</span>
              </h2>
              <PainelTabela
                v-if="vencidos(tipo).length"
                :legenda="t(`painel.financeiro.vencidos.legenda.${tipo}`)"
                :colunas="colunasVencidos"
                :linhas="vencidos(tipo)"
                cartao-no-mobile
              />
              <p v-else class="surface-glass p-4 text-sm text-muted">
                {{ t("painel.financeiro.vencidos.nenhum") }}
              </p>
            </div>
          </template>
        </section>

        <section v-if="ativo('top_categorias')" class="mt-6 sm:mt-8">
          <h2 class="mb-3 text-lg font-semibold text-highlighted">
            {{ t("painel.financeiro.categorias.titulo") }}
          </h2>
          <PainelTabela
            :legenda="t('painel.financeiro.categorias.legenda', { mes: rotuloMes(mes) })"
            :colunas="colunasCategorias"
            :linhas="categorias"
          />
        </section>
      </div>
    </template>
  </div>
</template>
