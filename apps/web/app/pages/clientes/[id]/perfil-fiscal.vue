<script setup lang="ts">
// Fiscal profile wizard (FE-02.3, RF-03). Each step saves the whole profile (PUT with If-Match);
// a returning user lands on the first step that still misses a field. Amounts are typed in pt-BR
// ("1.234,56") and sent as decimal text, never as JS numbers.
import type { FormSubmitEvent } from "@nuxt/ui"
import {
  FISCAL_REGIMES,
  SIMPLES_ANNEXES,
  UFS,
  fiscalErrorKey,
  fiscalStepSchema,
  formatDecimal,
  parseDecimal,
  profileBody,
  resumeStep,
  splitCodes,
  stepsFor,
  type FiscalProfile,
  type FiscalRegime,
  type FiscalStepState,
  type StepId,
} from "~/utils/fiscal-profile"

definePageMeta({ middleware: "auth", layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get, fiscalProfile, saveFiscalProfile } = useClients()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: profile, error: loadError } = await useAsyncData(`client-fiscal:${id}`, () =>
  fiscalProfile(id),
)
useHead({ title: () => `${t("fiscal.title")} · ${client.value?.legalName ?? ""}` })

const DECIMALS = [
  "revenue12m",
  "rbt12",
  "payroll12m",
  "proLabore12m",
  "individualContributors12m",
  "ratPercent",
  "fap",
] as const

function toState(p: FiscalProfile): FiscalStepState {
  return {
    regime: p.regime ?? "",
    regimeConfirmed: p.regimeConfirmed,
    mainCnae: p.mainCnae ?? "",
    secondaryCnaes: p.secondaryCnaes.join(", "),
    uf: p.uf ?? "",
    municipalityCode: p.municipalityCode ?? "",
    simplesAnnex: p.simplesAnnex ?? "",
    fpasCode: p.fpasCode ?? "",
    ...Object.fromEntries(DECIMALS.map((k) => [k, formatDecimal(p[k])])),
  } as FiscalStepState
}

const state = reactive<FiscalStepState>(toState(profile.value ?? ({} as FiscalProfile)))
const schema = fiscalStepSchema(t)
const regime = computed(() => (state.regime === "" ? null : (state.regime as FiscalRegime)))
const simples = computed(() => regime.value === "simples_nacional" || regime.value === "mei")
const steps = computed(() => stepsFor(regime.value))
const step = ref<StepId>(profile.value ? resumeStep(profile.value) : "regime")
const index = computed(() => steps.value.indexOf(step.value))
const last = computed(() => index.value === steps.value.length - 1)

const saving = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const f = (key: string) => t(`fiscal.fields.${key}`)
const options = <T extends string>(list: readonly T[], group: string) =>
  list.map((v) => ({ value: v, label: t(`fiscal.${group}.${v}`) }))
const blank = (v: string) => (v.trim() === "" ? null : v.trim())
const digits = (v: string) => blank(v)?.replace(/[\s./-]/g, "") ?? null

async function goTo(target: StepId) {
  step.value = target
  notice.value = null
  await nextTick()
  // Focus the step heading so screen readers announce the new step.
  document.getElementById("fiscal-step-title")?.focus()
}

async function onSubmit(event: FormSubmitEvent<FiscalStepState>) {
  if (!profile.value) return
  const s = event.data
  saving.value = true
  error.value = null
  const next: FiscalProfile = {
    ...profile.value,
    regime: regime.value,
    regimeConfirmed: s.regimeConfirmed && regime.value !== null,
    mainCnae: digits(s.mainCnae),
    secondaryCnaes: splitCodes(s.secondaryCnaes),
    uf: blank(s.uf),
    municipalityCode: digits(s.municipalityCode),
    simplesAnnex: blank(s.simplesAnnex),
    fpasCode: digits(s.fpasCode),
    ...Object.fromEntries(DECIMALS.map((k) => [k, parseDecimal(s[k])])),
  }
  try {
    profile.value = await saveFiscalProfile(id, profileBody(next), profile.value.version)
    Object.assign(state, toState(profile.value))
    const following = steps.value[index.value + 1]
    if (following) await goTo(following)
    else notice.value = t("fiscal.saved")
  } catch (e) {
    error.value = t(fiscalErrorKey(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="surface-glass motion-enter max-w-3xl p-6 sm:p-8">
    <p class="text-sm font-semibold text-primary">{{ t("fiscal.title") }}</p>
    <h1 class="mt-1 text-2xl font-semibold tracking-tight break-words text-highlighted">
      {{ client?.legalName ?? t("fiscal.title") }}
    </h1>

    <UAlert
      v-if="loadError || !profile"
      role="alert"
      color="error"
      variant="subtle"
      class="mt-4"
      :description="t(fiscalErrorKey(loadError))"
    />
    <template v-else>
      <nav :aria-label="t('fiscal.stepsLabel')" class="mt-6">
        <ol class="flex flex-wrap gap-2">
          <li v-for="(s, i) in steps" :key="s">
            <UButton
              size="sm"
              :variant="s === step ? 'solid' : 'outline'"
              :color="s === step ? 'primary' : 'neutral'"
              :aria-current="s === step ? 'step' : undefined"
              @click="goTo(s)"
            >
              {{ i + 1 }}. {{ t(`fiscal.steps.${s}`) }}
            </UButton>
          </li>
        </ol>
      </nav>

      <h2
        id="fiscal-step-title"
        tabindex="-1"
        class="mt-6 text-lg font-semibold text-highlighted focus:outline-none"
      >
        {{ t("fiscal.stepOf", { n: index + 1, total: steps.length }) }}:
        {{ t(`fiscal.steps.${step}`) }}
      </h2>
      <p class="mt-1 text-sm text-muted">{{ t(`fiscal.help.${step}`) }}</p>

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
        <template v-if="step === 'regime'">
          <UFormField :label="f('regime')" name="regime">
            <USelect
              v-model="state.regime"
              :items="options(FISCAL_REGIMES, 'regimes')"
              :placeholder="t('fiscal.choose')"
              class="w-full max-w-xs"
            />
          </UFormField>
          <p v-if="profile.regimeHint" class="text-sm text-muted">
            {{ t("fiscal.regimeHint", { regime: t(regimeKey(profile.regimeHint)) }) }}
          </p>
          <UFormField name="regimeConfirmed">
            <UCheckbox v-model="state.regimeConfirmed" :label="f('regimeConfirmed')" />
          </UFormField>
        </template>

        <template v-else-if="step === 'activity'">
          <UFormField :label="f('mainCnae')" name="mainCnae" :help="t('fiscal.help.cnae')">
            <UInput v-model="state.mainCnae" inputmode="numeric" class="w-full max-w-xs" />
          </UFormField>
          <UFormField
            :label="f('secondaryCnaes')"
            name="secondaryCnaes"
            :help="t('fiscal.help.cnaeList')"
          >
            <UTextarea v-model="state.secondaryCnaes" :rows="2" class="w-full" />
          </UFormField>
          <div class="grid gap-5 sm:grid-cols-2">
            <UFormField :label="f('uf')" name="uf">
              <USelect
                v-model="state.uf"
                :items="[...UFS]"
                :placeholder="t('fiscal.choose')"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="f('municipalityCode')"
              name="municipalityCode"
              :help="t('fiscal.help.municipality')"
            >
              <UInput v-model="state.municipalityCode" inputmode="numeric" class="w-full" />
            </UFormField>
          </div>
        </template>

        <template v-else-if="step === 'revenue'">
          <UFormField :label="f('revenue12m')" name="revenue12m" :help="t('fiscal.help.amount')">
            <UInput v-model="state.revenue12m" inputmode="decimal" class="w-full max-w-xs" />
          </UFormField>
          <template v-if="simples">
            <UFormField :label="f('rbt12')" name="rbt12" :help="t('fiscal.help.amount')">
              <UInput v-model="state.rbt12" inputmode="decimal" class="w-full max-w-xs" />
            </UFormField>
            <UFormField :label="f('simplesAnnex')" name="simplesAnnex">
              <USelect
                v-model="state.simplesAnnex"
                :items="options(SIMPLES_ANNEXES, 'annexes')"
                :placeholder="t('fiscal.choose')"
                class="w-full max-w-xs"
              />
            </UFormField>
          </template>
        </template>

        <template v-else-if="step === 'payroll'">
          <UFormField :label="f('payroll12m')" name="payroll12m" :help="t('fiscal.help.amount')">
            <UInput v-model="state.payroll12m" inputmode="decimal" class="w-full max-w-xs" />
          </UFormField>
          <template v-if="!simples">
            <UFormField :label="f('proLabore12m')" name="proLabore12m">
              <UInput v-model="state.proLabore12m" inputmode="decimal" class="w-full max-w-xs" />
            </UFormField>
            <UFormField :label="f('individualContributors12m')" name="individualContributors12m">
              <UInput
                v-model="state.individualContributors12m"
                inputmode="decimal"
                class="w-full max-w-xs"
              />
            </UFormField>
            <div class="grid gap-5 sm:grid-cols-3">
              <UFormField :label="f('ratPercent')" name="ratPercent">
                <UInput v-model="state.ratPercent" inputmode="decimal" class="w-full" />
              </UFormField>
              <UFormField :label="f('fap')" name="fap">
                <UInput v-model="state.fap" inputmode="decimal" class="w-full" />
              </UFormField>
              <UFormField :label="f('fpasCode')" name="fpasCode">
                <UInput v-model="state.fpasCode" inputmode="numeric" class="w-full" />
              </UFormField>
            </div>
          </template>
        </template>

        <div class="flex flex-wrap gap-3 pt-2">
          <UButton type="submit" size="lg" :loading="saving">
            {{ last ? t("fiscal.save") : t("fiscal.saveNext") }}
          </UButton>
          <UButton
            v-if="index > 0"
            color="neutral"
            variant="outline"
            size="lg"
            @click="goTo(steps[index - 1] ?? 'regime')"
          >
            {{ t("fiscal.previous") }}
          </UButton>
          <UButton :to="`/clientes/${id}`" color="neutral" variant="ghost" size="lg">
            {{ t("fiscal.back") }}
          </UButton>
        </div>
      </UForm>
    </template>
  </section>
</template>
