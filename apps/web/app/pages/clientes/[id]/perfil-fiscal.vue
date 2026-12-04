<script setup lang="ts">
// Fiscal profile wizard (FE-02.3, RF-03). Each step saves the whole profile (PUT with If-Match);
// a returning user lands on the first step that still misses a field. Amounts are typed in pt-BR
// ("1.234,56") and sent as decimal text, never as JS numbers.
import {
  DESTINATIONS,
  OPERATION_TYPES,
  classTribItems,
  emptyRow,
  mixBasis,
  mixSchema,
  toLines,
  toRows,
  type CodeItem,
  type MixState,
} from "~/utils/fiscal-mix"
import {
  PURCHASE_CATEGORIES,
  emptyBenefit,
  emptyPurchase,
  emptyStProduct,
  listsSchema,
  toListLines,
  toListsState,
  type ListsState,
} from "~/utils/fiscal-lists"
import {
  DECIMAL_FIELDS,
  FISCAL_REGIMES,
  PRESUMPTION_ACTIVITIES,
  SIMPLES_ANNEXES,
  UFS,
  cprbText,
  cprbValue,
  fiscalErrorKey,
  fiscalStepSchema,
  formatDecimal,
  parseDecimal,
  profileBody,
  resumeStep,
  splitCodes,
  stepEnabled,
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
const { get, fiscalProfile, saveFiscalProfile, searchCodes, taxSituations } = useClients()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const { data: profile, error: loadError } = await useAsyncData(`client-fiscal:${id}`, () =>
  fiscalProfile(id),
)
useHead({ title: () => `${t("fiscal.title")} · ${client.value?.legalName ?? ""}` })

function toState(p: FiscalProfile): FiscalStepState {
  return {
    regime: p.regime ?? "",
    regimeConfirmed: p.regimeConfirmed,
    mainCnae: p.mainCnae ?? "",
    secondaryCnaes: p.secondaryCnaes.join(", "),
    uf: p.uf ?? "",
    municipalityCode: p.municipalityCode ?? "",
    simplesAnnex: p.simplesAnnex ?? "",
    presumptionActivity: p.presumptionActivity ?? "",
    fpasCode: p.fpasCode ?? "",
    cprbOption: cprbText(p.cprbOption),
    ...Object.fromEntries(DECIMAL_FIELDS.map((k) => [k, formatDecimal(p[k])])),
  } as FiscalStepState
}

const state = reactive<FiscalStepState>(toState(profile.value ?? ({} as FiscalProfile)))
const EMPTY_LISTS = { creditablePurchases: [], stProducts: [], stateBenefits: [] }
const toMix = (p: FiscalProfile | null): MixState => ({
  mixBasis: mixBasis(p?.salesMix ?? []),
  salesMix: toRows(p?.salesMix ?? []),
})
const mix = reactive<MixState>(toMix(profile.value ?? null))
const stepSchema = fiscalStepSchema(t)
const salesSchema = mixSchema(t)
const lists = reactive<ListsState>(toListsState(profile.value ?? EMPTY_LISTS))
const listSchema = listsSchema(t)
/** Each step validates only its own state; the lists share one schema. */
const form = computed(() => {
  if (step.value === "sales") return { key: "sales", schema: salesSchema, state: mix }
  if (step.value === "purchases" || step.value === "icms") {
    return { key: "lists", schema: listSchema, state: lists }
  }
  return { key: "fields", schema: stepSchema, state }
})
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
// Plain string values, so the selects bind to the string form state.
const options = (list: readonly string[], group: string): { value: string; label: string }[] =>
  list.map((v) => ({ value: v, label: t(`fiscal.${group}.${v}`) }))
const ufItems: string[] = [...UFS]
const cprbItems = ["yes", "no"].map((v) => ({ value: v, label: t(`fiscal.cprb.${v}`) }))
/** Amount inputs of the profit and payroll steps, in display order. */
const PROFIT = [
  "accountingProfit12m", "irpjAdditions12m", "irpjExclusions12m", "irpjPriorLosses",
  "csllAdditions12m", "csllExclusions12m", "csllPriorLosses",
] as const // prettier-ignore
const PAYROLL = ["payroll12m", "proLabore12m", "individualContributors12m"] as const
const blank = (v: string) => (v.trim() === "" ? null : v.trim())
const digits = (v: string) => blank(v)?.replace(/[\s./-]/g, "") ?? null

async function goTo(target: StepId) {
  step.value = target
  notice.value = null
  await nextTick()
  // Focus the step heading so screen readers announce the new step, and keep the current step
  // visible in the step list, which scrolls sideways on narrow screens.
  document.getElementById("fiscal-step-title")?.focus()
  revealCurrentStep()
}

// The cClassTrib list is loaded once, on the first search.
let classTribs: Promise<(CodeItem & { cst: string })[]> | null = null
async function searchClassTrib(q: string) {
  classTribs ??= taxSituations().then(classTribItems)
  const needle = q.toLowerCase()
  const all = await classTribs.catch((e: unknown) => {
    classTribs = null
    throw e
  })
  return all
    .filter((i) => i.codigo.startsWith(q) || (i.descricao ?? "").toLowerCase().includes(needle))
    .slice(0, 20)
}
const pickClassTrib = (row: MixState["salesMix"][number], item: CodeItem) => {
  row.cst = (item as CodeItem & { cst?: string }).cst ?? ""
}

function revealCurrentStep() {
  document
    .querySelector<HTMLElement>('#fiscal-steps [aria-current="step"]')
    ?.scrollIntoView({ block: "nearest", inline: "nearest" })
}
onMounted(revealCurrentStep)

// Both forms validate their own state; the save always sends the whole profile.
async function onSubmit() {
  if (!profile.value) return
  const s = state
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
    presumptionActivity: blank(s.presumptionActivity),
    fpasCode: digits(s.fpasCode),
    cprbOption: cprbValue(s.cprbOption),
    ...Object.fromEntries(DECIMAL_FIELDS.map((k) => [k, parseDecimal(s[k])])),
    salesMix: toLines(mix.salesMix, mix.mixBasis),
    ...toListLines(lists),
  }
  try {
    profile.value = await saveFiscalProfile(id, profileBody(next), profile.value.version)
    Object.assign(state, toState(profile.value))
    Object.assign(mix, toMix(profile.value))
    Object.assign(lists, toListsState(profile.value))
    const following = steps.value[index.value + 1]
    if (following && stepEnabled(following, regime.value)) await goTo(following)
    else notice.value = t(following ? "fiscal.savedChooseRegime" : "fiscal.saved")
  } catch (e) {
    error.value = t(fiscalErrorKey(e))
  } finally {
    saving.value = false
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
      <!-- One row that scrolls sideways on narrow screens; padding keeps focus rings visible. -->
      <nav
        id="fiscal-steps"
        :aria-label="t('fiscal.stepsLabel')"
        class="-mx-1 mt-6 overflow-x-auto"
      >
        <ol class="flex w-max gap-2 p-1">
          <li v-for="(s, i) in steps" :key="s" class="shrink-0">
            <UButton
              size="sm"
              class="whitespace-nowrap"
              :variant="s === step ? 'solid' : 'outline'"
              :color="s === step ? 'primary' : 'neutral'"
              :aria-current="s === step ? 'step' : undefined"
              :disabled="!stepEnabled(s, regime)"
              :title="stepEnabled(s, regime) ? undefined : t('fiscal.chooseRegimeFirst')"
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

      <UForm
        :key="form.key"
        :schema="form.schema"
        :state="form.state"
        class="mt-6 space-y-5"
        @submit="onSubmit"
      >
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
                :items="ufItems"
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
          <UFormField :label="f('issRate')" name="issRate" :help="t('fiscal.help.issRate')">
            <UInput v-model="state.issRate" inputmode="decimal" class="w-full max-w-xs" />
          </UFormField>
          <UFormField
            v-if="regime === 'lucro_presumido'"
            :label="f('presumptionActivity')"
            name="presumptionActivity"
            :help="t('fiscal.help.presumptionActivity')"
          >
            <USelect
              v-model="state.presumptionActivity"
              :items="options(PRESUMPTION_ACTIVITIES, 'activities')"
              :placeholder="t('fiscal.choose')"
              class="w-full"
            />
          </UFormField>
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

        <template v-else-if="step === 'profit'">
          <div class="grid gap-5 sm:grid-cols-2">
            <UFormField
              v-for="k in PROFIT"
              :key="k"
              :label="f(k)"
              :name="k"
              :help="t(`fiscal.help.${k === 'accountingProfit12m' ? 'signedAmount' : 'amount'}`)"
              :class="k === 'accountingProfit12m' ? 'sm:col-span-2' : undefined"
            >
              <UInput v-model="state[k]" inputmode="decimal" class="w-full" />
            </UFormField>
          </div>
        </template>

        <template v-else-if="step === 'payroll'">
          <UFormField
            v-for="k in PAYROLL"
            :key="k"
            :label="f(k)"
            :name="k"
            :help="t('fiscal.help.amount')"
          >
            <UInput v-model="state[k]" inputmode="decimal" class="w-full max-w-xs" />
          </UFormField>
          <div class="grid gap-5 sm:grid-cols-3">
            <UFormField :label="f('ratPercent')" name="ratPercent" :help="t('fiscal.help.percent')">
              <UInput v-model="state.ratPercent" inputmode="decimal" class="w-full" />
            </UFormField>
            <UFormField :label="f('fap')" name="fap" :help="t('fiscal.help.fap')">
              <UInput v-model="state.fap" inputmode="decimal" class="w-full" />
            </UFormField>
            <UFormField :label="f('fpasCode')" name="fpasCode" :help="t('fiscal.help.fpas')">
              <UInput v-model="state.fpasCode" inputmode="numeric" class="w-full" />
            </UFormField>
          </div>
          <UFormField :label="f('cprbOption')" name="cprbOption" :help="t('fiscal.help.cprb')">
            <USelect
              v-model="state.cprbOption"
              :items="cprbItems"
              :placeholder="t('fiscal.notInformed')"
              class="w-full max-w-xs"
            />
          </UFormField>
        </template>

        <template v-else-if="step === 'sales'">
          <UFormField :label="f('mixBasis')" name="mixBasis">
            <URadioGroup
              v-model="mix.mixBasis"
              orientation="horizontal"
              :items="options(['share', 'amount'], 'basis')"
            />
          </UFormField>
          <fieldset
            v-for="(row, i) in mix.salesMix"
            :key="i"
            class="space-y-4 rounded-md border border-default p-4"
          >
            <legend class="px-1 text-sm font-semibold">
              {{ t("fiscal.mix.line", { n: i + 1 }) }}
            </legend>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="f('operationType')" :name="`salesMix.${i}.operationType`">
                <USelect
                  v-model="row.operationType"
                  :items="options(OPERATION_TYPES, 'operations')"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="f('destination')" :name="`salesMix.${i}.destination`">
                <USelect
                  v-model="row.destination"
                  :items="options(DESTINATIONS, 'destinations')"
                  class="w-full"
                />
              </UFormField>
            </div>
            <ClientsCodeSearch
              v-model="row.code"
              :name="`salesMix.${i}.code`"
              :label="f(row.operationType === 'goods' ? 'ncm' : 'nbs')"
              :help="t(`fiscal.help.${row.operationType === 'goods' ? 'ncm' : 'nbs'}`)"
              :search="(q: string) => searchCodes(row.operationType === 'goods' ? 'ncm' : 'nbs', q)"
            />
            <UFormField :label="f('description')" :name="`salesMix.${i}.description`">
              <UInput v-model="row.description" class="w-full" />
            </UFormField>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField
                :label="f(mix.mixBasis === 'share' ? 'sharePercent' : 'amount')"
                :name="`salesMix.${i}.value`"
                :help="t(`fiscal.help.${mix.mixBasis === 'share' ? 'percent' : 'amount'}`)"
              >
                <UInput v-model="row.value" inputmode="decimal" class="w-full" />
              </UFormField>
              <ClientsCodeSearch
                v-model="row.cClassTrib"
                :name="`salesMix.${i}.cClassTrib`"
                :label="f('cClassTrib')"
                :help="t(row.cst ? 'fiscal.help.cst' : 'fiscal.help.cClassTrib', { cst: row.cst })"
                :search="searchClassTrib"
                @update:model-value="row.cst = ''"
                @pick="(item: CodeItem) => pickClassTrib(row, item)"
              />
            </div>
            <UButton color="neutral" variant="ghost" size="sm" @click="mix.salesMix.splice(i, 1)">
              {{ t("fiscal.mix.remove", { n: i + 1 }) }}
            </UButton>
          </fieldset>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :disabled="mix.salesMix.length >= 200"
            @click="mix.salesMix.push(emptyRow())"
          >
            {{ t("fiscal.mix.add") }}
          </UButton>
        </template>

        <template v-else-if="step === 'purchases'">
          <fieldset
            v-for="(row, i) in lists.creditablePurchases"
            :key="i"
            class="grid gap-4 rounded-md border border-default p-4 sm:grid-cols-3"
          >
            <legend class="px-1 text-sm font-semibold">
              {{ t("fiscal.lists.purchase", { n: i + 1 }) }}
            </legend>
            <UFormField :label="f('category')" :name="`creditablePurchases.${i}.category`">
              <USelect
                v-model="row.category"
                :items="options(PURCHASE_CATEGORIES, 'categories')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="f('description')" :name="`creditablePurchases.${i}.description`">
              <UInput v-model="row.description" class="w-full" />
            </UFormField>
            <UFormField
              :label="f('amount')"
              :name="`creditablePurchases.${i}.amount`"
              :help="t('fiscal.help.amount')"
            >
              <UInput v-model="row.amount" inputmode="decimal" class="w-full" />
            </UFormField>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              class="sm:col-span-3 justify-self-start"
              @click="lists.creditablePurchases.splice(i, 1)"
            >
              {{ t("fiscal.lists.remove") }}
            </UButton>
          </fieldset>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :disabled="lists.creditablePurchases.length >= 50"
            @click="lists.creditablePurchases.push(emptyPurchase())"
          >
            {{ t("fiscal.lists.addPurchase") }}
          </UButton>
        </template>

        <template v-else-if="step === 'icms'">
          <h3 class="font-semibold text-highlighted">{{ t("fiscal.lists.stTitle") }}</h3>
          <UFormField name="stProducts" />
          <fieldset
            v-for="(row, i) in lists.stProducts"
            :key="`st${i}`"
            class="grid gap-4 rounded-md border border-default p-4 sm:grid-cols-2"
          >
            <legend class="px-1 text-sm font-semibold">
              {{ t("fiscal.lists.stProduct", { n: i + 1 }) }}
            </legend>
            <ClientsCodeSearch
              v-model="row.ncm"
              :name="`stProducts.${i}.ncm`"
              :label="f('ncm')"
              :help="t('fiscal.help.ncm')"
              :search="(q: string) => searchCodes('ncm', q)"
            />
            <UFormField
              :label="f('cest')"
              :name="`stProducts.${i}.cest`"
              :help="t('fiscal.help.cest')"
            >
              <UInput v-model="row.cest" inputmode="numeric" class="w-full" />
            </UFormField>
            <UFormField :label="f('description')" :name="`stProducts.${i}.description`">
              <UInput v-model="row.description" class="w-full" />
            </UFormField>
            <UFormField
              :label="f('sharePercent')"
              :name="`stProducts.${i}.sharePercent`"
              :help="t('fiscal.help.percent')"
            >
              <UInput v-model="row.sharePercent" inputmode="decimal" class="w-full" />
            </UFormField>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              class="justify-self-start"
              @click="lists.stProducts.splice(i, 1)"
            >
              {{ t("fiscal.lists.remove") }}
            </UButton>
          </fieldset>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :disabled="lists.stProducts.length >= 500"
            @click="lists.stProducts.push(emptyStProduct())"
          >
            {{ t("fiscal.lists.addStProduct") }}
          </UButton>

          <h3 class="pt-4 font-semibold text-highlighted">{{ t("fiscal.lists.benefitsTitle") }}</h3>
          <fieldset
            v-for="(row, i) in lists.stateBenefits"
            :key="`b${i}`"
            class="grid gap-4 rounded-md border border-default p-4 sm:grid-cols-2"
          >
            <legend class="px-1 text-sm font-semibold">
              {{ t("fiscal.lists.benefit", { n: i + 1 }) }}
            </legend>
            <UFormField :label="f('uf')" :name="`stateBenefits.${i}.uf`">
              <USelect
                v-model="row.uf"
                :items="ufItems"
                :placeholder="t('fiscal.choose')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="f('benefitCode')" :name="`stateBenefits.${i}.code`">
              <UInput v-model="row.code" class="w-full" />
            </UFormField>
            <UFormField :label="f('description')" :name="`stateBenefits.${i}.description`">
              <UInput v-model="row.description" class="w-full" />
            </UFormField>
            <UFormField
              :label="f('legalReference')"
              :name="`stateBenefits.${i}.legalReference`"
              :help="t('fiscal.help.legalReference')"
            >
              <UInput v-model="row.legalReference" class="w-full" />
            </UFormField>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              class="justify-self-start"
              @click="lists.stateBenefits.splice(i, 1)"
            >
              {{ t("fiscal.lists.remove") }}
            </UButton>
          </fieldset>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :disabled="lists.stateBenefits.length >= 50"
            @click="lists.stateBenefits.push(emptyBenefit())"
          >
            {{ t("fiscal.lists.addBenefit") }}
          </UButton>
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
        </div>
      </UForm>
    </template>
  </section>
</template>
