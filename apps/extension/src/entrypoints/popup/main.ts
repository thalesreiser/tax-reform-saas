import { browser } from "wxt/browser"
import "~/assets/style.css"
import { STATUS_MESSAGES, testConnection } from "~/lib/connection"
import { ENVIRONMENT_LABELS, keyPrefix } from "~/lib/environments"
import { apiUrls, localStore } from "~/lib/runtime"
import { loadSettings } from "~/lib/settings"

const statusLine = document.getElementById("status") as HTMLParagraphElement
const environmentLine = document.getElementById("environment") as HTMLParagraphElement

document.getElementById("options")?.addEventListener("click", () => {
  void browser.runtime.openOptionsPage()
})

async function render(): Promise<void> {
  const settings = await loadSettings(localStore)
  if (!settings) {
    statusLine.textContent = "Nenhuma chave configurada. Abra as configurações para colar a chave."
    statusLine.dataset.ok = "false"
    return
  }
  const label = ENVIRONMENT_LABELS[settings.environment]
  environmentLine.textContent = `${label} · ${keyPrefix(settings.apiKey)}`
  const result = await testConnection(settings, apiUrls)
  statusLine.textContent = STATUS_MESSAGES[result.status]
  statusLine.dataset.ok = String(result.status === "connected")
}

void render()
