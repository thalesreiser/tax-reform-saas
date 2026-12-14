<script setup lang="ts">
import { shareUrl } from "~/utils/share-links"
// "Compartilhar" on the result page (FE-03.4, RF-09): creates a read-only link for the business
// owner (BE-02.6) and copies it. The link is also shown, for browsers that refuse the clipboard.
import { errorStatus } from "~/utils/auth"

const props = defineProps<{ clientId: string; simulationId: string }>()
const { t } = useI18n()
const { create } = useShareLinks()

const link = ref<{ url: string; expiresAt: string } | null>(null)
const copied = ref(false)
const pending = ref(false)
const failure = ref<string | null>(null)

async function copy(url: string) {
  try {
    await navigator.clipboard.writeText(url)
    copied.value = true
  } catch {
    copied.value = false
  }
}

async function share() {
  pending.value = true
  failure.value = null
  try {
    const created = await create(props.clientId, props.simulationId)
    const url = shareUrl(window.location.origin, created.token)
    link.value = { url, expiresAt: new Date(created.expiresAt).toLocaleDateString("pt-BR") }
    await copy(url)
  } catch (e) {
    failure.value =
      errorStatus(e) === 409 ? t("simulation.share.conflict") : t("simulation.share.error")
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="print:hidden">
    <UButton
      id="simulation-share"
      icon="i-lucide-share-2"
      color="neutral"
      variant="outline"
      size="sm"
      :loading="pending"
      @click="share"
    >
      {{ t("simulation.share.action") }}
    </UButton>
    <p v-if="failure" role="alert" class="mt-2 text-sm text-error">{{ failure }}</p>
    <div v-if="link" id="simulation-share-link" class="mt-3 space-y-1" role="status">
      <UInput
        :model-value="link.url"
        readonly
        class="w-full"
        :aria-label="t('simulation.share.label')"
      />
      <p class="text-xs text-muted">
        {{ copied ? t("simulation.share.copied") : t("simulation.share.copyManually") }}
        {{ t("simulation.share.expires", { date: link.expiresAt }) }}
      </p>
    </div>
  </div>
</template>
