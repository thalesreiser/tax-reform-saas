import { defineConfig } from "wxt"
import { apiHostPermissions, resolveApiUrls } from "./src/lib/environments"

/** The government issuer the extension will assist (EXT-01.1 spike, ADR 009). */
const EMISSOR_NACIONAL = "https://www.nfse.gov.br/*"

export default defineConfig({
  srcDir: "src",
  manifest: {
    // Placeholders until the product name is chosen (Q-01).
    name: "Calculadora IBS/CBS (nome provisório)",
    description: "Calcula CBS e IBS pelo motor oficial para a NFS-e do Emissor Nacional.",
    // storage: keep the API key and environment in storage.local.
    permissions: ["storage"],
    // Only the configured API origins (test/live) and the Emissor Nacional.
    host_permissions: [...apiHostPermissions(resolveApiUrls(process.env)), EMISSOR_NACIONAL],
  },
})
