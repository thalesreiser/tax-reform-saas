<script setup lang="ts">
// Result of a stored simulation (FE-03.2, RF-04/RF-07): yearly totals per scenario and the breakdown
// per tax, consumption apart from income and payroll taxes (ADR 012). Years pending a decision or
// failed in the engine never show a number; estimates and the engine/rule versions are shown.
import {
  TAX_GROUPS,
  allNotices,
  chartSeries,
  findLine,
  formatMoney,
  groupTaxes,
  parseResult,
  rangeYears,
  scenarioYears,
  type YearCell,
} from "~/utils/simulation-result"
import type { SimulationScenario } from "~/utils/simulation"

definePageMeta({ middleware: "auth", layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const simulationId = String(route.params.simulationId)
const { get } = useClients()
const { detail } = useSimulation()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: simulation, error: loadError } = await useAsyncData(
  `simulation:${simulationId}`,
  () => detail(id, simulationId),
)
useHead({ title: () => `${t("simulation.result.title")} · ${client.value?.legalName ?? ""}` })

const result = computed(() => (simulation.value ? parseResult(simulation.value) : null))
const years = computed(() => (simulation.value ? rangeYears(simulation.value) : []))
const scenarioName = (s: SimulationScenario) => t(`simulation.scenarios.${s}`)
const series = computed(() =>
  result.value ? chartSeries(result.value, years.value, scenarioName) : [],
)
const notices = computed(() => (result.value ? allNotices(result.value) : []))
const tables = computed(() =>
  (result.value?.scenarios ?? []).map((s) => {
    const cells = scenarioYears(s, years.value)
    const groups = TAX_GROUPS.map((group) => ({ group, taxes: groupTaxes(cells, group) })).filter(
      (g) => g.taxes.length > 0,
    )
    const excluded = cells.some((c) => c.result?.consumption.some((l) => !l.inTotal) === true)
    return { scenario: s.scenario, cells, groups, excluded }
  }),
)
const blocked = (c: YearCell) =>
  c.status === "engine-error" ? t("simulation.result.engineError") : t("simulation.result.pending")
const createdAt = computed(() =>
  simulation.value ? new Date(simulation.value.createdAt).toLocaleString("pt-BR") : "",
)
</script>

<template>
  <section class="motion-enter space-y-6">
    <div class="surface-glass p-6 sm:p-8">
      <UButton
        :to="`/clientes/${id}/simulacao`"
        color="neutral"
        variant="link"
        size="sm"
        icon="i-lucide-arrow-left"
        class="-ms-1 mb-3 px-1 print:hidden"
      >
        {{ t("simulation.result.back") }}
      </UButton>
      <SimulationPrintHeader
        :client-name="client?.legalName ?? null"
        :client-cnpj="client?.cnpj ?? null"
        class="mb-4"
      />
      <p class="text-sm font-semibold text-primary">{{ t("simulation.result.title") }}</p>
      <h1 class="mt-1 text-2xl font-semibold tracking-tight break-words text-highlighted">
        {{ simulation?.label ?? client?.legalName ?? t("simulation.result.title") }}
      </h1>
      <p v-if="simulation" class="mt-1 text-sm text-muted">
        {{ t("simulation.result.createdAt", { date: createdAt }) }}
      </p>
      <SimulationShareButton
        v-if="simulation?.status === 'done'"
        :client-id="id"
        :simulation-id="simulationId"
        class="mt-3"
      />

      <UAlert
        v-if="loadError || !simulation"
        role="alert"
        color="error"
        variant="subtle"
        class="mt-4"
        :description="t('simulation.result.loadError')"
      />
      <UAlert
        v-else-if="simulation.status === 'failed' || !result"
        id="simulation-failed"
        role="alert"
        color="error"
        variant="subtle"
        class="mt-4"
        :description="t('simulation.result.failed')"
      />
      <UAlert
        v-if="simulation?.provisional"
        id="simulation-provisional"
        role="note"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        class="mt-4"
        :title="t('simulation.result.provisional')"
      />
      <UAlert
        v-if="notices.length"
        id="simulation-notices"
        role="note"
        color="neutral"
        variant="subtle"
        class="mt-4"
        :title="t('simulation.result.notices')"
      >
        <template #description>
          <ul class="list-disc ps-5">
            <li v-for="n in notices" :key="n">{{ n }}</li>
          </ul>
        </template>
      </UAlert>
    </div>

    <template v-if="simulation && result && simulation.status === 'done'">
      <PainelGraficoBarras
        :titulo="t('simulation.result.chart')"
        :categorias="years.map(String)"
        :series="series"
        formato="moeda"
        :nota="simulation.provisional ? t('simulation.result.estimate') : undefined"
      />

      <div
        v-for="table in tables"
        :key="table.scenario"
        class="surface-glass overflow-x-auto p-4 sm:p-5"
      >
        <table class="w-full min-w-max text-sm">
          <caption class="mb-3 text-start text-base font-semibold text-highlighted">
            {{
              t("simulation.result.breakdown", { scenario: scenarioName(table.scenario) })
            }}
          </caption>
          <thead>
            <tr class="text-muted">
              <th scope="col" class="py-2 pe-4 text-start font-medium">
                {{ t("simulation.result.tax") }}
              </th>
              <th
                v-for="c in table.cells"
                :key="c.year"
                scope="col"
                class="px-2 py-2 text-end font-medium"
              >
                {{ c.year }}
              </th>
            </tr>
          </thead>
          <tbody v-for="g in table.groups" :key="g.group">
            <tr>
              <th
                scope="colgroup"
                :colspan="table.cells.length + 1"
                class="pt-3 pb-1 text-start text-xs font-semibold tracking-wide text-primary uppercase"
              >
                {{ t(`simulation.result.groups.${g.group}`) }}
              </th>
            </tr>
            <tr v-for="tax in g.taxes" :key="tax" class="border-t border-default">
              <th scope="row" class="py-1.5 pe-4 text-start font-normal">{{ tax }}</th>
              <td v-for="c in table.cells" :key="c.year" class="px-2 py-1.5 text-end tabular-nums">
                <template v-if="c.result && findLine(c, g.group, tax)">
                  {{ formatMoney(findLine(c, g.group, tax)?.amount ?? "") }}
                  <sup v-if="findLine(c, g.group, tax)?.inTotal === false" class="text-muted"
                    >*</sup
                  >
                </template>
                <span v-else class="text-dimmed">–</span>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr class="border-t-2 border-default font-semibold text-highlighted">
              <th scope="row" class="py-2 pe-4 text-start">{{ t("simulation.result.total") }}</th>
              <td
                v-for="c in table.cells"
                :key="c.year"
                class="px-2 py-2 text-end tabular-nums"
                :data-status="c.status"
              >
                <template v-if="c.result">{{ formatMoney(c.result.total) }}</template>
                <span v-else class="text-xs font-normal text-warning">{{ blocked(c) }}</span>
              </td>
            </tr>
          </tfoot>
        </table>
        <p v-if="table.excluded" class="mt-2 text-xs text-muted">
          {{ t("simulation.result.notInTotal") }}
        </p>
      </div>

      <dl id="simulation-versions" class="surface-glass grid gap-2 p-4 text-xs text-muted sm:p-5">
        <div>
          <dt class="font-semibold">{{ t("simulation.result.engineTags") }}</dt>
          <dd>{{ simulation.engineTags.join(", ") || "–" }}</dd>
        </div>
        <div>
          <dt class="font-semibold">{{ t("simulation.result.ruleVersions") }}</dt>
          <dd>{{ simulation.ruleVersions.join(", ") || "–" }}</dd>
        </div>
      </dl>

      <SimulationCalculationMemory :simulation="simulation" />
    </template>
  </section>
</template>
