<script setup lang="ts">
// Simulation form (FE-03.1, RF-04/RF-05). Only a complete fiscal profile can be simulated; the
// request goes to the endpoint proposed for BE-02.4 (pending), see `useSimulation`.
import { fiscalErrorKey } from "~/utils/fiscal-profile"
import {
  SIMULATION_SCENARIOS,
  SIMULATION_YEARS,
  defaultScenarios,
  pendingSteps,
  simulationErrorKey,
  simulationRequest,
  simulationSchema,
  type SimulationState,
} from "~/utils/simulation"

definePageMeta({ middleware: "auth", layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get, fiscalProfile } = useClients()
const { completeness, run } = useSimulation()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: profile, error: loadError } = await useAsyncData(`client-fiscal:${id}`, () =>
  fiscalProfile(id),
)
const { data: check } = await useAsyncData(`client-completeness:${id}`, () => completeness(id))
useHead({ title: () => `${t("simulation.title")} · ${client.value?.legalName ?? ""}` })

const pending = computed(() => (check.value ? pendingSteps(check.value) : []))
const ready = computed(() => check.value?.complete === true)

const schema = simulationSchema(t)
const state = reactive<SimulationState>({
  scenarios: defaultScenarios(),
  fromYear: SIMULATION_YEARS[0],
  toYear: SIMULATION_YEARS[SIMULATION_YEARS.length - 1],
  label: "",
})
const scenarioItems = SIMULATION_SCENARIOS.map((v) => ({
  value: v,
  label: t(`simulation.scenarios.${v}`),
}))
const yearItems: number[] = [...SIMULATION_YEARS]

const sending = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

async function onSubmit() {
  if (!profile.value || !ready.value) return
  sending.value = true
  error.value = null
  notice.value = null
  try {
    await run(id, simulationRequest(state, profile.value.version))
    notice.value = t("simulation.sent")
  } catch (e) {
    error.value = t(simulationErrorKey(e))
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <section class="surface-glass motion-enter max-w-3xl p-6 sm:p-8">
    <UButton
      :to="`/clientes/${id}`"
      color="neutral"
      variant="link"
      size="sm"
      icon="i-lucide-arrow-left"
      class="-ms-1 mb-3 px-1"
    >
      {{ t("fiscal.back") }}
    </UButton>
    <p class="text-sm font-semibold text-primary">{{ t("simulation.title") }}</p>
    <h1 class="mt-1 text-2xl font-semibold tracking-tight break-words text-highlighted">
      {{ client?.legalName ?? t("simulation.title") }}
    </h1>
    <p class="mt-1 text-sm text-muted">{{ t("simulation.help") }}</p>

    <UAlert
      v-if="loadError || !profile"
      role="alert"
      color="error"
      variant="subtle"
      class="mt-4"
      :description="t(fiscalErrorKey(loadError))"
    />
    <template v-else>
      <UAlert
        v-if="!ready"
        id="simulation-incomplete"
        role="status"
        color="warning"
        variant="subtle"
        class="mt-4"
        :title="t('simulation.incomplete')"
      >
        <template #description>
          <ul v-if="pending.length" class="list-disc ps-5">
            <li v-for="s in pending" :key="s">{{ t(`fiscal.steps.${s}`) }}</li>
          </ul>
          <UButton
            :to="`/clientes/${id}/perfil-fiscal`"
            variant="link"
            class="mt-2 px-0"
            icon="i-lucide-scale"
          >
            {{ t("simulation.completeProfile") }}
          </UButton>
        </template>
      </UAlert>

      <UAlert v-if="error" role="alert" color="error" variant="subtle" class="mt-4">
        <template #description>{{ error }}</template>
      </UAlert>
      <UAlert
        v-if="notice"
        role="status"
        color="success"
        variant="subtle"
        class="mt-4"
        :description="notice"
      />

      <UForm :schema="schema" :state="state" class="mt-6 space-y-5" @submit="onSubmit">
        <UFormField :label="t('simulation.fields.scenarios')" name="scenarios">
          <UCheckboxGroup v-model="state.scenarios" :items="scenarioItems" />
        </UFormField>
        <div class="flex flex-wrap gap-4">
          <UFormField :label="t('simulation.fields.fromYear')" name="fromYear">
            <USelect v-model="state.fromYear" :items="yearItems" class="w-32" />
          </UFormField>
          <UFormField :label="t('simulation.fields.toYear')" name="toYear">
            <USelect v-model="state.toYear" :items="yearItems" class="w-32" />
          </UFormField>
        </div>
        <UFormField
          :label="t('simulation.fields.label')"
          :hint="t('simulation.optional')"
          name="label"
        >
          <UInput v-model="state.label" name="label" class="w-full max-w-md" />
        </UFormField>
        <UButton type="submit" icon="i-lucide-play" :loading="sending" :disabled="!ready">
          {{ t("simulation.submit") }}
        </UButton>
      </UForm>
    </template>
  </section>
</template>
