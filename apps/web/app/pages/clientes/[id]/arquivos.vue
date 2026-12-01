<script setup lang="ts">
// Dashboard files of a client (PNL-03.4): pick or drop one CSV/XLSX, checked here (type, size)
// before the upload, with progress, then the list of recent uploads. API errors (415/422/413/503)
// get pt-BR messages; status changes are announced in a polite live region.
import {
  ACEITOS,
  corStatus,
  erroArquivoKey,
  problemaArquivo,
  rotuloData,
  rotuloDataHora,
  rotuloTamanho,
} from "~/utils/painel/arquivos"

definePageMeta({ middleware: "auth", layout: "app" })
const { t } = useI18n()
const route = useRoute()
const id = String(route.params.id)
const { get } = useClients()
const uploads = useDashboardUploads()

const { data: client } = await useAsyncData(`client:${id}`, () => get(id))
const {
  data: lista,
  error: erroLista,
  refresh,
} = await useAsyncData(`client-dashboard-uploads:${id}`, () => uploads.list(id))
useHead({ title: () => `${t("painel.arquivos.titulo")} · ${client.value?.legalName ?? ""}` })

const a = (chave: string, params: Record<string, unknown> = {}) =>
  t(`painel.arquivos.${chave}`, params)
const status = ref("")
const erro = ref<string | null>(null)
const progresso = ref<number | null>(null)
const arrastando = ref(false)
const seletor = useTemplateRef<HTMLInputElement>("seletor")

async function enviar(file: File | undefined) {
  if (!file || progresso.value !== null) return
  erro.value = null
  status.value = ""
  const problema = problemaArquivo(file)
  if (problema) {
    erro.value = t(problema)
    return
  }
  progresso.value = 0
  status.value = a("enviando", { nome: file.name, pct: 0 })
  try {
    await uploads.upload(id, file, (pct) => {
      progresso.value = pct
    })
    status.value = a("enviado", { nome: file.name })
    await refresh()
  } catch (e) {
    status.value = ""
    erro.value = t(erroArquivoKey(e, "enviar"))
  } finally {
    progresso.value = null
  }
}

function onEscolha(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  void enviar(file)
}

function onSoltar(event: DragEvent) {
  arrastando.value = false
  void enviar(event.dataTransfer?.files[0])
}

const colunas = ["arquivo", "tamanho", "status", "enviado", "guardado"] as const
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
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">{{ a("titulo") }}</h1>
      <p class="mt-1 text-sm text-muted">{{ a("intro") }}</p>

      <div
        class="mt-6 flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors"
        :class="arrastando ? 'border-primary bg-primary/5' : 'border-default'"
        data-dropzone
        @dragover.prevent="arrastando = true"
        @dragleave="arrastando = false"
        @drop.prevent="onSoltar"
      >
        <label for="arquivo-painel" class="sr-only">{{ a("seletor") }}</label>
        <input
          id="arquivo-painel"
          ref="seletor"
          type="file"
          class="sr-only"
          :accept="ACEITOS"
          :disabled="progresso !== null"
          @change="onEscolha"
        />
        <UButton
          icon="i-lucide-upload"
          size="lg"
          :loading="progresso !== null"
          aria-controls="arquivo-painel"
          @click="seletor?.click()"
        >
          {{ a("escolher") }}
        </UButton>
        <p class="hidden text-sm text-muted sm:block">{{ a("soltar") }}</p>
        <UProgress
          v-if="progresso !== null"
          v-model="progresso"
          class="mt-2 w-full max-w-sm"
          :aria-label="a('seletor')"
        />
      </div>

      <p aria-live="polite" class="mt-3 min-h-5 text-sm text-muted" data-upload-status>
        {{ status }}
      </p>
      <UAlert v-if="erro" role="alert" color="error" variant="subtle" :description="erro" />

      <h2 class="mt-8 mb-3 text-lg font-semibold text-highlighted">{{ a("recentes") }}</h2>
      <UAlert
        v-if="erroLista"
        role="alert"
        color="error"
        variant="subtle"
        :description="t(erroArquivoKey(erroLista, 'carregar'))"
      />
      <p v-else-if="!lista?.items.length" class="text-sm text-muted">{{ a("nenhum") }}</p>
      <template v-else>
        <!-- Phones: one card per file, like the dashboard tables (decision 2026-12-01). -->
        <ul class="space-y-2 sm:hidden" :aria-label="a('legenda')" data-cards>
          <li
            v-for="item in lista?.items ?? []"
            :key="item.id"
            class="rounded-xl border border-default p-3"
          >
            <div class="flex items-start justify-between gap-3">
              <p class="min-w-0 truncate font-medium text-highlighted">{{ item.originalFilename }}</p>
              <UBadge :color="corStatus[item.status]" variant="subtle" class="shrink-0">
                {{ a(`status.${item.status}`) }}
              </UBadge>
            </div>
            <dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-muted tabular-nums">
              <dt>{{ a("colunas.tamanho") }}</dt>
              <dd>{{ rotuloTamanho(item.sizeBytes) }}</dd>
              <dt>{{ a("colunas.enviado") }}</dt>
              <dd>
                <time :datetime="item.createdAt">{{ rotuloDataHora(item.createdAt) }}</time>
              </dd>
              <dt>{{ a("colunas.guardado") }}</dt>
              <dd>
                <time :datetime="item.retainUntil">{{ rotuloData(item.retainUntil) }}</time>
              </dd>
            </dl>
          </li>
        </ul>
        <div class="hidden overflow-x-auto sm:block">
          <table class="w-full text-left text-sm">
            <caption class="sr-only">
              {{
                a("legenda")
              }}
            </caption>
            <thead class="text-xs text-muted">
              <tr>
                <th v-for="c in colunas" :key="c" scope="col" class="px-2 py-2 font-medium">
                  {{ a(`colunas.${c}`) }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in lista?.items ?? []"
                :key="item.id"
                class="border-t border-default"
              >
                <td class="max-w-48 truncate px-2 py-2" :title="item.originalFilename">
                  {{ item.originalFilename }}
                </td>
                <td class="px-2 py-2 whitespace-nowrap tabular-nums">
                  {{ rotuloTamanho(item.sizeBytes) }}
                </td>
                <td class="px-2 py-2">
                  <UBadge :color="corStatus[item.status]" variant="subtle">
                    {{ a(`status.${item.status}`) }}
                  </UBadge>
                </td>
                <td class="px-2 py-2 whitespace-nowrap tabular-nums">
                  <time :datetime="item.createdAt">{{ rotuloDataHora(item.createdAt) }}</time>
                </td>
                <td class="px-2 py-2 whitespace-nowrap tabular-nums">
                  <time :datetime="item.retainUntil">{{ rotuloData(item.retainUntil) }}</time>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </section>
  </div>
</template>
