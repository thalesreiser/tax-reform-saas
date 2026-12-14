<script setup lang="ts">
import { errorStatus } from "~/utils/auth"
import type { Client, RegistryField } from "~/utils/clients"

// Fetches the client's CNPJ again (BrasilAPI) and updates the registry fields (BE-02.2b).
const props = defineProps<{ client: Client }>()
const emit = defineEmits<{ refreshed: [client: Client] }>()
const { t } = useI18n()
const api = useClients()

const loading = ref(false)
const message = ref<{ color: "success" | "error"; text: string } | null>(null)

function errorKey(error: unknown): string {
  const status = errorStatus(error)
  if (status === 422) return "clients.refresh.notFound"
  if (status === 502 || status === 504) return "clients.refresh.unavailable"
  return clientErrorKey(error, "save")
}

function summary(changed: RegistryField[]): string {
  if (changed.length === 0) return t("clients.refresh.unchanged")
  const fields = changed.map((f) => t(`clients.refresh.fields.${f}`)).join(", ")
  return t("clients.refresh.updated", { fields })
}

async function refresh() {
  loading.value = true
  message.value = null
  try {
    const { client, changed } = await api.refreshRegistry(props.client.id)
    emit("refreshed", client)
    message.value = { color: "success", text: summary(changed) }
  } catch (e) {
    message.value = { color: "error", text: t(errorKey(e)) }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div>
    <UButton variant="outline" icon="i-lucide-refresh-cw" :loading="loading" @click="refresh">
      {{ t("clients.refresh.action") }}
    </UButton>
    <UAlert
      v-if="message"
      :role="message.color === 'error' ? 'alert' : 'status'"
      :color="message.color"
      variant="subtle"
      class="mt-3"
      :description="message.text"
    />
  </div>
</template>
