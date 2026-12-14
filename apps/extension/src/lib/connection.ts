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
  /** The client company behind the key (GET /v1/me), when the key was accepted. */
  client?: { name: string; cnpjMasked: string }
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

/** The scope the extension needs for its XML calls (EXT-01.3). */
const REQUIRED_SCOPE = "xml:write"

/** pt-BR status line, naming the connected client when there is one. */
export function connectionMessage(result: ConnectionResult): string {
  const text =
    result.status === "connected" && result.client
      ? `Conectado como ${result.client.name} (CNPJ ${result.client.cnpjMasked}).`
      : STATUS_MESSAGES[result.status]
  return result.requestId ? `${text} (código ${result.requestId})` : text
}

/**
 * Checks the key with GET /v1/me (BE-03.9), which any valid key may call and which names the
 * client company behind it; nothing is stored.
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
    const me = await client.me()
    const status = me.key.scopes.includes(REQUIRED_SCOPE) ? "connected" : "missing-scope"
    return { status, client: me.client }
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
