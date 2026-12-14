import { ApiError, NetworkError, RateLimitError, TaxReformClient, TimeoutError } from "@trs/sdk"
import type { ApiUrls } from "./environments"
import type { Settings } from "./settings"

export type ConnectionStatus =
  | "connected"
  | "missing-scope"
  | "invalid-key"
  | "rate-limited"
  | "unreachable"
  | "unavailable"
  | "error"

export interface ConnectionResult {
  status: ConnectionStatus
  /** Request id to quote to support, when the API sent one. */
  requestId?: string
}

/** pt-BR text for each status. */
export const STATUS_MESSAGES: Record<ConnectionStatus, string> = {
  connected: "Conectado. A chave foi aceita pela API.",
  "missing-scope": "Chave reconhecida, mas sem permissão para validar XML (escopo xml:write).",
  "invalid-key": "Chave inválida, revogada ou de outro ambiente.",
  "rate-limited": "Muitas requisições. Tente novamente em instantes.",
  unreachable: "Não foi possível falar com a API. Verifique a internet.",
  unavailable: "Este ambiente ainda não está disponível nesta versão da extensão.",
  error: "A API respondeu com um erro inesperado.",
}

/** An empty IBSCBS group: the API answers with a validation result, nothing is stored. */
const PROBE = { documentType: "nfse", xml: "<IBSCBS/>" } as const

/**
 * Checks the key with one authenticated call. The public API has no "who am I" route yet, so it
 * validates a tiny XML; any 2xx proves the key works.
 */
export async function testConnection(
  settings: Settings,
  urls: ApiUrls,
  fetchImpl?: typeof fetch,
): Promise<ConnectionResult> {
  const baseUrl = urls[settings.environment]
  if (!baseUrl) return { status: "unavailable" }
  const client = new TaxReformClient({
    apiKey: settings.apiKey,
    baseUrl,
    timeoutMs: 10_000,
    maxRetries: 0,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  })
  try {
    await client.validateXml(PROBE)
    return { status: "connected" }
  } catch (error) {
    if (error instanceof RateLimitError) return withId("rate-limited", error)
    if (error instanceof ApiError) {
      if (error.status === 401) return withId("invalid-key", error)
      if (error.status === 403) return withId("missing-scope", error)
      return withId("error", error)
    }
    if (error instanceof TimeoutError || error instanceof NetworkError) {
      return { status: "unreachable" }
    }
    return { status: "error" }
  }
}

function withId(status: ConnectionStatus, error: ApiError): ConnectionResult {
  return error.requestId ? { status, requestId: error.requestId } : { status }
}
