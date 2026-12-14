import "~/assets/style.css"
import { testConnection, STATUS_MESSAGES } from "~/lib/connection"
import { ENVIRONMENTS, ENVIRONMENT_LABELS, type Environment } from "~/lib/environments"
import { apiUrls, localStore } from "~/lib/runtime"
import { clearSettings, loadSettings, saveSettings, validateSettings } from "~/lib/settings"

const SETTINGS_ERRORS = {
  "invalid-key": "Formato de chave inválido. Cole a chave completa (trs_test_… ou trs_live_…).",
  "environment-mismatch":
    "A chave não é deste ambiente: use trs_test_ em Teste e trs_live_ em Produção.",
} as const

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing #${id}`)
  return found as T
}

const form = element<HTMLFormElement>("form")
const environmentSelect = element<HTMLSelectElement>("environment")
const keyInput = element<HTMLInputElement>("apiKey")
const statusLine = element<HTMLParagraphElement>("status")

function showStatus(text: string, ok?: boolean): void {
  statusLine.textContent = text
  if (ok === undefined) delete statusLine.dataset.ok
  else statusLine.dataset.ok = String(ok)
}

for (const environment of ENVIRONMENTS) {
  const option = new Option(ENVIRONMENT_LABELS[environment], environment)
  option.disabled = apiUrls[environment] === undefined
  environmentSelect.add(option)
}

void loadSettings(localStore).then((saved) => {
  if (!saved) return
  environmentSelect.value = saved.environment
  keyInput.value = saved.apiKey
})

form.addEventListener("submit", (event) => {
  event.preventDefault()
  void (async () => {
    const settings = {
      environment: environmentSelect.value as Environment,
      apiKey: keyInput.value.trim(),
    }
    const error = validateSettings(settings)
    if (error) return showStatus(SETTINGS_ERRORS[error], false)
    await saveSettings(localStore, settings)
    showStatus("Testando conexão…")
    const result = await testConnection(settings, apiUrls)
    const suffix = result.requestId ? ` (código ${result.requestId})` : ""
    showStatus(STATUS_MESSAGES[result.status] + suffix, result.status === "connected")
  })()
})

element<HTMLButtonElement>("clear").addEventListener("click", () => {
  void clearSettings(localStore).then(() => {
    keyInput.value = ""
    showStatus("Chave removida deste navegador.")
  })
})
