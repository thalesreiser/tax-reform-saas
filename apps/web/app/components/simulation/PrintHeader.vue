<script setup lang="ts">
// Branded printout of a simulation result (BE-02.5, RF-08): the print button and the header that
// only appears on paper, with the office logo and name, the client and when it was printed. The PDF
// comes from the browser's print dialog, as the dashboard printout (PNL-03.3).
import { imprimirPainel, registrarImpressao, rotuloGeradoEm } from "~/utils/painel/impressao"
import { reportFileTitle } from "~/utils/simulation-report"
import { formatCnpj } from "~/utils/cnpj"
import type { OfficeSettings } from "~/utils/office"

const props = defineProps<{ clientName: string | null; clientCnpj: string | null }>()
const { t } = useI18n()
const api = useOfficeSettings()

// The brand is optional on the printout: without it the header falls back to the office name only.
const { data: office } = await useAsyncData<OfficeSettings | null>(
  "simulation-report-office",
  async () => {
    try {
      return await api.get()
    } catch {
      return null
    }
  },
)

const printedAt = ref("")
let stop = () => {}
onMounted(() => {
  let title = ""
  stop = registrarImpressao(window, document.documentElement, () => {
    const now = new Date()
    printedAt.value = rotuloGeradoEm(now)
    title = document.title
    document.title = reportFileTitle(t("simulation.report.filePrefix"), props.clientName, now)
  })
  const restoreTitle = () => {
    if (title) document.title = title
    title = ""
  }
  window.addEventListener("afterprint", restoreTitle)
  const stopPrint = stop
  stop = () => {
    stopPrint()
    window.removeEventListener("afterprint", restoreTitle)
  }
})
onBeforeUnmount(() => stop())
</script>

<template>
  <div>
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      icon="i-lucide-printer"
      class="print:hidden"
      data-action="print-report"
      @click="imprimirPainel()"
    >
      {{ t("simulation.report.print") }}
    </UButton>
    <header
      id="simulation-report-header"
      class="hidden items-center gap-4 border-b border-default pb-3 text-sm print:flex"
    >
      <img
        v-if="office?.logo"
        :src="api.logoSrc(office.logo)"
        :alt="t('office.brand.logoAlt', { name: office.name })"
        class="max-h-14 max-w-40 object-contain"
      />
      <div class="min-w-0">
        <p v-if="office?.name" class="font-semibold text-highlighted">{{ office.name }}</p>
        <p v-if="clientName" class="text-muted">
          {{ t("simulation.report.client", { name: clientName }) }}
          <template v-if="clientCnpj"> · {{ formatCnpj(clientCnpj) }}</template>
        </p>
        <p v-if="printedAt" class="text-muted">
          {{ t("painel.financeiro.geradoEm", { data: printedAt }) }}
        </p>
      </div>
    </header>
  </div>
</template>
