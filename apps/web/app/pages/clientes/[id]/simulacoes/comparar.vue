<script setup lang="ts">
// Comparison of stored simulations (FE-03.3, RF-05): yearly totals per simulation and scenario side
// by side, with the lowest total of each year highlighted. Years pending a decision or failed in the
// engine never show a number (the stored result of each simulation gives the year status).
import {
  COMPARE_MAX,
  COMPARE_MIN,
  cheapest,
  compareSeries,
  compareYears,
  type CompareCell,
  type CompareSeries,
  type SimulationSummary,
} from "~/utils/simulation-compare"
import { formatMoney, parseResult } from "~/utils/simulation-result"

definePageMeta({ middleware: "auth", layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get } = useClients()
const { list, compare, detail } = useSimulation()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: saved, error: listError } = await useAsyncData(`simulations:${id}`, () => list(id))
useHead({ title: () => `${t("simulation.compare.title")} · ${client.value?.legalName ?? ""}` })

const done = computed(() => (saved.value?.items ?? []).filter((s) => s.status === "done"))
const selected = ref<string[]>([])
const dateOf = (s: SimulationSummary) => new Date(s.createdAt).toLocaleString("pt-BR")
const nameOf = (s: SimulationSummary) =>
  s.label ?? t("simulation.compare.untitled", { date: dateOf(s) })
const items = computed(() =>
  done.value.map((s) => ({
    value: s.id,
    label: nameOf(s),
    description: `${String(s.fromYear)}–${String(s.toYear)} · ${s.scenarios
      .map((sc) => t(`simulation.scenarios.${sc}`))
      .join(", ")}`,
    disabled: selected.value.length >= COMPARE_MAX && !selected.value.includes(s.id),
  })),
)
const canCompare = computed(
  () => selected.value.length >= COMPARE_MIN && selected.value.length <= COMPARE_MAX,
)

const loading = ref(false)
const failed = ref(false)
const years = ref<number[]>([])
const series = ref<CompareSeries[]>([])
const provisional = ref(false)

async function run() {
  if (!canCompare.value) return
  loading.value = true
  failed.value = false
  try {
    const ids = [...selected.value]
    const [comparison, ...details] = await Promise.all([
      compare(id, ids),
      ...ids.map((s) => detail(id, s)),
    ])
    const stored = comparison.simulations.map((s) => {
      const d = details.find((x) => x.id === s.id)
      return d ? parseResult(d) : null
    })
    years.value = compareYears(comparison)
    series.value = compareSeries(comparison, stored, years.value)
    provisional.value = comparison.simulations.some((s) => s.provisional)
  } catch {
    failed.value = true
    series.value = []
  } finally {
    loading.value = false
  }
}

const seriesName = (s: CompareSeries) =>
  `${nameOf(s.simulation)} · ${t(`simulation.scenarios.${s.scenario}`)}`
const chart = computed(() =>
  series.value.map((s) => ({
    nome: seriesName(s),
    // Converted to a number for drawing only, no arithmetic.
    valores: s.cells.map((c) => (c.total === null ? null : Number(c.total))),
  })),
)
const lowest = computed(() => years.value.map((_, i) => cheapest(series.value, i)))
const blocked = (c: CompareCell) =>
  c.status === null
    ? t("simulation.compare.outOfRange")
    : c.status === "engine-error"
      ? t("simulation.result.engineError")
      : t("simulation.result.pending")
</script>

<template>
  <section class="motion-enter space-y-6">
    <div class="surface-glass p-6 sm:p-8">
      <UButton
        :to="`/clientes/${id}`"
        color="neutral"
        variant="link"
        size="sm"
        icon="i-lucide-arrow-left"
        class="-ms-1 mb-3 px-1"
      >
        {{ client?.legalName ?? t("simulation.compare.title") }}
      </UButton>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t("simulation.compare.title") }}
      </h1>
      <p class="mt-1 text-sm text-muted">{{ t("simulation.compare.intro") }}</p>

      <UAlert
        v-if="listError"
        role="alert"
        color="error"
        variant="subtle"
        class="mt-4"
        :description="t('simulation.compare.loadError')"
      />
      <p v-else-if="done.length === 0" id="compare-empty" class="mt-4 text-sm text-muted">
        {{ t("simulation.compare.empty") }}
      </p>
      <form v-else class="mt-4 space-y-4" @submit.prevent="run">
        <UFormField :label="t('simulation.compare.pick')">
          <UCheckboxGroup v-model="selected" :items="items" />
        </UFormField>
        <div class="flex flex-wrap items-center gap-3">
          <UButton
            type="submit"
            :disabled="!canCompare"
            :loading="loading"
            icon="i-lucide-git-compare"
          >
            {{ t("simulation.compare.submit") }}
          </UButton>
          <span class="text-sm text-muted" aria-live="polite">
            {{ t("simulation.compare.selection", { count: selected.length }) }}
          </span>
        </div>
      </form>

      <UAlert
        v-if="failed"
        id="compare-failed"
        role="alert"
        color="error"
        variant="subtle"
        class="mt-4"
        :description="t('simulation.compare.compareError')"
      />
      <UAlert
        v-if="provisional"
        id="compare-provisional"
        role="note"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        class="mt-4"
        :title="t('simulation.result.provisional')"
      />
    </div>

    <template v-if="series.length">
      <PainelGraficoBarras
        :titulo="t('simulation.compare.chart')"
        :categorias="years.map(String)"
        :series="chart"
        formato="moeda"
        :nota="provisional ? t('simulation.result.estimate') : undefined"
      />

      <div class="surface-glass overflow-x-auto p-4 sm:p-5">
        <table id="compare-table" class="w-full min-w-max text-sm">
          <caption class="mb-3 text-start text-base font-semibold text-highlighted">
            {{
              t("simulation.compare.table")
            }}
          </caption>
          <thead>
            <tr class="text-muted">
              <th scope="col" class="py-2 pe-4 text-start font-medium">
                {{ t("simulation.compare.series") }}
              </th>
              <th v-for="y in years" :key="y" scope="col" class="px-2 py-2 text-end font-medium">
                {{ y }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(s, i) in series"
              :key="`${s.simulation.id}:${s.scenario}`"
              class="border-t border-default"
            >
              <th scope="row" class="py-1.5 pe-4 text-start font-normal">{{ seriesName(s) }}</th>
              <td
                v-for="(c, yi) in s.cells"
                :key="c.year"
                class="px-2 py-1.5 text-end tabular-nums"
                :data-status="c.status ?? 'out-of-range'"
                :data-cheapest="lowest[yi]?.includes(i) ? 'true' : undefined"
                :class="lowest[yi]?.includes(i) ? 'font-semibold text-success' : undefined"
              >
                <template v-if="c.total !== null">
                  {{ formatMoney(c.total) }}
                  <span v-if="lowest[yi]?.includes(i)" class="sr-only">
                    ({{ t("simulation.compare.cheapest") }})
                  </span>
                </template>
                <span v-else class="text-xs text-warning">{{ blocked(c) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="mt-2 text-xs text-muted">
          <span class="font-semibold text-success">{{ t("simulation.compare.cheapestKey") }}</span>
          {{ t("simulation.compare.cheapest") }}
        </p>
      </div>
    </template>
  </section>
</template>
