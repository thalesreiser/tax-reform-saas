<script setup lang="ts">
// Column mapping of a client's dashboard source (PNL-03.4). The form is checked with the shared
// zod schema before PUT; saves send the version read (If-Match), so a change made elsewhere in
// the meantime is refused (412) and the accountant reloads instead of overwriting it.
import {
  ACCOUNTING_REGIMES,
  CANONICAL_COLUMNS,
  DASHBOARD_KPIS,
  DATE_FORMATS,
  MAPPING_SOURCE_TYPES,
  NUMBER_FORMATS,
} from "@trs/shared-types"
import {
  corpoMapeamento,
  erroMapeamentoKey,
  estadoInicial,
  obrigatoria,
  validarMapeamento,
  type EstadoMapeamento,
  type RespostaMapeamento,
} from "~/utils/painel/mapeamento"

definePageMeta({ middleware: ["auth", "module-painel"], layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get, dashboardMapping, saveDashboardMapping } = useClients()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const {
  data: atual,
  error: erroCarga,
  refresh,
} = await useAsyncData(`client-dashboard-mapping:${id}`, () => dashboardMapping(id))
useHead({ title: () => `${t("painel.mapeamento.titulo")} · ${client.value?.legalName ?? ""}` })

const state = reactive<EstadoMapeamento>(estadoInicial(atual.value?.config ?? null))
const salvando = ref(false)
const erro = ref<string | null>(null)
const conflito = ref(false)
const aviso = ref<string | null>(null)
// Focus by id: a template ref is not reliable inside the async page under Suspense.
const focarAviso = () => document.getElementById("mapeamento-aviso")?.focus()

const m = (chave: string) => t(`painel.mapeamento.${chave}`)
const arquivo = computed(() => state.tipo !== "contaazul")
const opcoes = <T extends string>(lista: readonly T[], grupo: string) =>
  lista.map((v) => ({ value: v, label: m(`${grupo}.${v}`) }))

const validar = (s: Partial<EstadoMapeamento>) =>
  validarMapeamento(s as EstadoMapeamento, atual.value?.config ?? null, t)

function aplicar(resposta: RespostaMapeamento) {
  atual.value = resposta
  Object.assign(state, estadoInicial(resposta.config))
}

async function salvar() {
  if (!atual.value) return
  salvando.value = true
  erro.value = null
  conflito.value = false
  aviso.value = null
  try {
    const corpo = corpoMapeamento(state, atual.value.config)
    aplicar(await saveDashboardMapping(id, corpo, atual.value.version))
    aviso.value = m("salvo")
    await nextTick()
    focarAviso()
  } catch (e) {
    const chave = erroMapeamentoKey(e, "salvar")
    conflito.value = chave.endsWith(".conflito")
    erro.value = t(chave)
  } finally {
    salvando.value = false
  }
}

/** After a conflict: loads the version saved elsewhere, discarding the edits on screen. */
async function recarregar() {
  await refresh()
  if (atual.value) aplicar(atual.value)
  erro.value = null
  conflito.value = false
  aviso.value = m("recarregado")
  await nextTick()
  focarAviso()
}
</script>

<template>
  <div class="motion-enter">
    <UButton
      :to="`/clientes/${id}`"
      color="neutral"
      variant="ghost"
      icon="i-lucide-arrow-left"
      class="-ml-2"
    >
      {{ client?.legalName ?? t("clients.form.back") }}
    </UButton>

    <section class="surface-glass mt-2 max-w-3xl p-6 sm:p-8">
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">{{ m("titulo") }}</h1>
      <p class="mt-1 text-sm text-muted">{{ m("intro") }}</p>

      <UAlert
        v-if="erroCarga"
        role="alert"
        color="error"
        variant="subtle"
        class="mt-4"
        :description="t(erroMapeamentoKey(erroCarga, 'carregar'))"
      />

      <div v-else-if="atual">
        <div
          v-if="aviso"
          id="mapeamento-aviso"
          tabindex="-1"
          role="status"
          class="mt-4 rounded-md focus:outline-none"
        >
          <UAlert color="success" variant="subtle" :description="aviso" />
        </div>
        <UAlert v-if="erro" role="alert" color="error" variant="subtle" class="mt-4">
          <template #description>
            <p>{{ erro }}</p>
            <UButton
              v-if="conflito"
              size="sm"
              variant="outline"
              class="mt-2"
              data-action="recarregar"
              @click="recarregar"
            >
              {{ m("recarregar") }}
            </UButton>
          </template>
        </UAlert>

        <UForm
          :state="state"
          :validate="validar"
          :validate-on="['blur', 'change']"
          class="mt-6 space-y-8"
          @submit="salvar"
        >
          <UFormField :label="m('fonte')" name="tipo" required>
            <URadioGroup
              v-model="state.tipo"
              name="tipo"
              orientation="horizontal"
              :items="opcoes(MAPPING_SOURCE_TYPES, 'fontes')"
              class="flex-wrap"
            />
          </UFormField>

          <fieldset v-if="arquivo" class="space-y-4">
            <legend class="font-semibold text-highlighted">{{ m("colunasTitulo") }}</legend>
            <p class="text-sm text-muted">{{ m("colunasAjuda") }}</p>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField
                v-for="coluna in CANONICAL_COLUMNS"
                :key="coluna"
                :label="m(`colunas.${coluna}`)"
                :name="`colunas.${coluna}`"
                :required="obrigatoria(coluna)"
                :hint="obrigatoria(coluna) ? undefined : m('opcional')"
              >
                <UInput
                  v-model="state.colunas[coluna]"
                  :name="`colunas.${coluna}`"
                  autocomplete="off"
                  spellcheck="false"
                  :maxlength="200"
                  class="w-full"
                />
              </UFormField>
            </div>
          </fieldset>
          <p v-else class="text-sm text-muted" data-contaazul>{{ m("contaAzulAjuda") }}</p>

          <div class="grid gap-4 sm:grid-cols-3">
            <UFormField :label="m('formatoNumero')" name="formato_numero">
              <USelect
                v-model="state.formato_numero"
                name="formato_numero"
                :items="opcoes(NUMBER_FORMATS, 'numeros')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="m('formatoData')" name="formato_data">
              <USelect
                v-model="state.formato_data"
                name="formato_data"
                :items="opcoes(DATE_FORMATS, 'datas')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="m('regime')" name="regime" :help="m('regimeAjuda')">
              <USelect
                v-model="state.regime"
                name="regime"
                :items="opcoes(ACCOUNTING_REGIMES, 'regimes')"
                class="w-full"
              />
            </UFormField>
          </div>

          <UFormField :label="m('kpis')" name="kpis_ativos" required>
            <UCheckboxGroup
              v-model="state.kpis_ativos"
              name="kpis_ativos"
              :items="opcoes(DASHBOARD_KPIS, 'kpisNomes')"
              class="grid gap-2 sm:grid-cols-2"
            />
          </UFormField>

          <UButton type="submit" size="lg" :loading="salvando" class="w-full sm:w-auto">
            {{ m("salvar") }}
          </UButton>
        </UForm>
      </div>
    </section>
  </div>
</template>
