<script setup lang="ts">
// Calculation memory and notices of a stored simulation (FE-03.5, RF-07), collapsed by default.
// Shows only what the stored result records; years pending a decision or failed in the engine show
// their status, error and notices, never amounts.
import type { SimulationScenario } from "~/utils/simulation"
import type { SimulationDetail } from "~/utils/simulation-result"
import { formatMoney } from "~/utils/simulation-result"
import { engineErrorText, formatRate, memoryLines, parseMemory } from "~/utils/simulation-memory"

const props = defineProps<{ simulation: SimulationDetail }>()
const { t } = useI18n()
const memory = computed(() => parseMemory(props.simulation))
const scenarioName = (s: SimulationScenario) => t(`simulation.scenarios.${s}`)
const m = (key: string) => t(`simulation.memory.${key}`)
</script>

<template>
  <details v-if="memory" id="simulation-memory" class="surface-glass group p-4 sm:p-5">
    <summary class="cursor-pointer text-base font-semibold text-highlighted">
      {{ m("title") }}
    </summary>
    <p class="mt-2 text-xs text-muted">{{ m("intro") }}</p>

    <section v-for="s in memory.scenarios" :key="s.scenario" class="mt-4 space-y-3">
      <h3 class="text-sm font-semibold text-primary">{{ scenarioName(s.scenario) }}</h3>
      <ul v-if="s.notices?.length" class="list-disc ps-5 text-xs text-muted">
        <li v-for="n in s.notices" :key="n">{{ n }}</li>
      </ul>

      <div
        v-for="y in s.years"
        :key="y.year"
        class="overflow-x-auto border-t border-default pt-3"
        :data-year="y.year"
        :data-status="y.status"
      >
        <p class="text-sm font-semibold text-highlighted">
          {{ y.year }}
          <span v-if="y.status !== 'computed'" class="ms-2 text-xs font-normal text-warning">
            {{
              y.status === "engine-error"
                ? t("simulation.result.engineError")
                : t("simulation.result.pending")
            }}
          </span>
          <span v-if="y.provisional" class="ms-2 text-xs font-normal text-warning">
            {{ t("simulation.result.estimate") }}
          </span>
        </p>

        <table v-if="y.status === 'computed'" class="mt-2 w-full min-w-max text-xs">
          <thead>
            <tr class="text-muted">
              <th scope="col" class="py-1 pe-3 text-start font-medium">
                {{ t("simulation.result.tax") }}
              </th>
              <th scope="col" class="px-2 py-1 text-end font-medium">{{ m("base") }}</th>
              <th scope="col" class="px-2 py-1 text-end font-medium">{{ m("rate") }}</th>
              <th scope="col" class="px-2 py-1 text-end font-medium">{{ m("amount") }}</th>
              <th scope="col" class="ps-2 py-1 text-start font-medium">{{ m("source") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in memoryLines(y)" :key="`${r.group}:${r.line.tax}`">
              <th scope="row" class="py-1 pe-3 text-start font-normal">
                {{ r.line.tax }}
                <span class="text-muted">· {{ t(`simulation.result.groups.${r.group}`) }}</span>
              </th>
              <td class="px-2 py-1 text-end tabular-nums">
                {{ r.line.base == null ? "–" : formatMoney(r.line.base) }}
              </td>
              <td class="px-2 py-1 text-end tabular-nums">{{ formatRate(r.line.rate) }}</td>
              <td class="px-2 py-1 text-end tabular-nums">
                {{ formatMoney(r.line.amount)
                }}<sup v-if="!r.line.inTotal" class="text-muted">*</sup>
              </td>
              <td class="ps-2 py-1">{{ m(`sources.${r.line.source}`) }}</td>
            </tr>
          </tbody>
        </table>

        <dl class="mt-2 grid gap-1 text-xs text-muted">
          <div v-if="y.engineTag">
            <dt class="inline font-semibold">{{ m("engineTag") }}:</dt>
            <dd class="inline">{{ y.engineTag }}</dd>
          </div>
          <div v-if="y.ruleVersions?.length">
            <dt class="inline font-semibold">{{ m("ruleVersions") }}:</dt>
            <dd class="inline">{{ y.ruleVersions.join(", ") }}</dd>
          </div>
          <div v-if="y.engineError" class="engine-error">
            <dt class="inline font-semibold">{{ m("engineError") }}:</dt>
            <dd class="inline">{{ engineErrorText(y.engineError) }}</dd>
          </div>
        </dl>
        <ul v-if="y.notices.length" class="mt-2 list-disc ps-5 text-xs text-muted">
          <li v-for="n in y.notices" :key="n">{{ n }}</li>
        </ul>
      </div>
    </section>
  </details>
</template>
