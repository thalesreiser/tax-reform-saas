<script setup lang="ts">
// Code field with a search in the engine reference tables (FE-02.3): type a code or words, press
// "Buscar" and pick a result. The code can also be typed directly; the API checks its format.
import type { CodeItem } from "~/utils/fiscal-mix"

const props = defineProps<{
  name: string
  label: string
  help?: string
  search: (q: string) => Promise<CodeItem[]>
}>()
const emit = defineEmits<{ pick: [item: CodeItem] }>()
const model = defineModel<string>({ required: true })
const { t } = useI18n()

const results = ref<CodeItem[] | null>(null)
const searching = ref(false)
const failed = ref(false)
const listId = useId()

async function run() {
  if (model.value.trim() === "") return
  searching.value = true
  failed.value = false
  try {
    results.value = await props.search(model.value.trim())
  } catch {
    results.value = null
    failed.value = true
  } finally {
    searching.value = false
  }
}

function pick(item: CodeItem) {
  model.value = item.codigo
  results.value = null
  emit("pick", item)
}
</script>

<template>
  <UFormField :label="label" :name="name" :help="help">
    <div class="flex gap-2">
      <UInput
        v-model="model"
        class="w-full"
        :aria-controls="results ? listId : undefined"
        @keydown.enter.prevent="run"
      />
      <UButton color="neutral" variant="outline" :loading="searching" @click="run">
        {{ t("fiscal.search.button") }}
      </UButton>
    </div>
    <p v-if="failed" role="alert" class="mt-1 text-sm text-error">
      {{ t("fiscal.search.failed") }}
    </p>
    <div v-if="results" :id="listId" role="status" class="mt-2">
      <p v-if="results.length === 0" class="text-sm text-muted">{{ t("fiscal.search.none") }}</p>
      <ul v-else class="max-h-48 space-y-1 overflow-y-auto">
        <li v-for="item in results" :key="item.codigo">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            class="w-full text-left"
            @click="pick(item)"
          >
            <span class="font-mono">{{ item.codigo }}</span> {{ item.descricao ?? "" }}
          </UButton>
        </li>
      </ul>
    </div>
  </UFormField>
</template>
