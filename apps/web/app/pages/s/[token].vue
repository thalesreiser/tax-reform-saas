<script setup lang="ts">
// Business owner view of a shared simulation (FE-03.4, RF-09): public, no login, mobile-first. A
// plain-language summary first, then the chart and the totals per year. Years pending a decision or
// failed in the engine never show a number. An expired, revoked or unknown link shows a notice
// without data. No office or client branding: the API does not return it.
import { errorStatus } from "~/utils/auth"
import {
  overallCheapest,
  parseSharedResult,
  yearSummaries,
  type YearSummary,
} from "~/utils/shared-simulation"
import { chartSeries, formatMoney, rangeYears } from "~/utils/simulation-result"
import type { SimulationScenario } from "~/utils/simulation"

definePageMeta({ layout: false })
const { t } = useI18n()
const route = useRoute()
const token = String(route.params.token)
const { get } = useSharedSimulation()

// The token is the key of the data: never cached between visitors nor sent to other hosts. An
// expired, revoked or unknown link (404) resolves to null; other failures stay errors.
const { data: shared, error } = await useAsyncData(
  `shared:${token}`,
  () =>
    get(token).catch((e: unknown) => {
      if (errorStatus(e) === 404) return null
      throw e
    }),
  { getCachedData: () => undefined },
)
useHead({
  title: t("shared.title"),
  meta: [
    { name: "robots", content: "noindex, nofollow" },
    { name: "referrer", content: "no-referrer" },
  ],
})

const notFound = computed(() => !error.value && shared.value === null)
const result = computed(() => (shared.value ? parseSharedResult(shared.value) : null))
const years = computed(() => (shared.value ? rangeYears(shared.value) : []))
const scenarioName = (s: SimulationScenario) => t(`simulation.scenarios.${s}`)
const summaries = computed(() => (result.value ? yearSummaries(result.value, years.value) : []))
const winner = computed(() => overallCheapest(summaries.value))
const series = computed(() =>
  result.value ? chartSeries(result.value, years.value, scenarioName) : [],
)
const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR")
const dates = computed(() =>
  shared.value
    ? t("shared.dates", {
        created: date(shared.value.createdAt),
        expires: date(shared.value.expiresAt),
      })
    : "",
)
const list = (items: string[]) => items.join(", ") || "–"
const blocked = (status: YearSummary["rows"][number]["status"]) =>
  status === "engine-error" ? t("simulation.result.engineError") : t("simulation.result.pending")
</script>

<template>
  <div class="min-h-dvh">
    <main class="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:py-10">
      <AppWordmark class="mb-2" />

      <div v-if="!shared || !result" id="shared-unavailable" class="surface-glass p-5" role="alert">
        <h1 class="text-xl font-semibold text-highlighted">
          {{ notFound ? t("shared.notFound.title") : t("shared.error.title") }}
        </h1>
        <p class="mt-2 text-sm text-muted">
          {{ notFound ? t("shared.notFound.description") : t("shared.error.description") }}
        </p>
      </div>

      <template v-else>
        <section id="shared-summary" class="surface-glass p-5" aria-labelledby="shared-heading">
          <p class="text-sm font-semibold text-primary">{{ t("shared.title") }}</p>
          <h1 id="shared-heading" class="mt-1 text-2xl font-semibold text-highlighted">
            <template v-if="winner">
              {{ t("shared.summary.winner", { scenario: scenarioName(winner) }) }}
            </template>
            <template v-else>{{ t("shared.summary.mixed") }}</template>
          </h1>
          <p v-if="shared.label" class="mt-1 text-sm text-muted">{{ shared.label }}</p>
          <UAlert
            v-if="shared.provisional"
            id="shared-provisional"
            role="note"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            class="mt-4"
            :title="t('simulation.result.provisional')"
          />
          <ul class="mt-4 space-y-2">
            <li
              v-for="s in summaries"
              :key="s.year"
              class="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-default pt-2"
              :data-year="s.year"
            >
              <span class="font-semibold tabular-nums">{{ s.year }}</span>
              <span v-if="s.cheapest" class="text-end">
                {{ scenarioName(s.cheapest.scenario) }} ·
                <span class="tabular-nums">{{ formatMoney(s.cheapest.total) }}</span>
                <span v-if="s.partial" class="block text-xs text-muted">
                  {{ t("shared.summary.partial") }}
                </span>
              </span>
              <span v-else class="text-sm text-warning">{{ t("shared.summary.none") }}</span>
            </li>
          </ul>
        </section>

        <PainelGraficoBarras
          :titulo="t('simulation.result.chart')"
          :categorias="years.map(String)"
          :series="series"
          formato="moeda"
          :nota="shared.provisional ? t('simulation.result.estimate') : undefined"
        />

        <section id="shared-breakdown" class="space-y-3" aria-labelledby="shared-breakdown-title">
          <h2 id="shared-breakdown-title" class="text-lg font-semibold text-highlighted">
            {{ t("shared.breakdown") }}
          </h2>
          <div v-for="s in summaries" :key="s.year" class="surface-glass p-4">
            <h3 class="font-semibold tabular-nums">{{ s.year }}</h3>
            <dl class="mt-2 space-y-1 text-sm">
              <div
                v-for="r in s.rows"
                :key="r.scenario"
                class="flex justify-between gap-3"
                :data-status="r.status"
              >
                <dt>{{ scenarioName(r.scenario) }}</dt>
                <dd v-if="r.total !== null" class="tabular-nums">{{ formatMoney(r.total) }}</dd>
                <dd v-else class="text-xs text-warning">{{ blocked(r.status) }}</dd>
              </div>
            </dl>
          </div>
        </section>

        <footer id="shared-meta" class="space-y-1 px-1 text-xs text-muted">
          <p>{{ dates }}</p>
          <p>{{ t("simulation.result.engineTags") }}: {{ list(shared.engineTags) }}</p>
          <p>{{ t("simulation.result.ruleVersions") }}: {{ list(shared.ruleVersions) }}</p>
        </footer>
      </template>
    </main>
  </div>
</template>
