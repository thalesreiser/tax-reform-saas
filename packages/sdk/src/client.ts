import { ApiError, NetworkError, RateLimitError, TimeoutError } from "./errors.js"
import type {
  Calculation,
  GenerateXmlRequest,
  GeneratedXml,
  Invoice,
  Me,
  Problem,
  ValidateXmlRequest,
  XmlValidation,
} from "./types.js"

export interface ClientOptions {
  /** API key of a client company, sent as `Authorization: Bearer <key>`. */
  apiKey: string
  /** API origin without the /v1 path, e.g. https://api.example.com. */
  baseUrl: string
  /** Per-attempt timeout in milliseconds. Default 30 000. */
  timeoutMs?: number
  /** Retries after a 429, honouring Retry-After. Default 2; 0 disables. */
  maxRetries?: number
  /** Longest wait before a retry (ms); a longer Retry-After fails at once. Default 60 000. */
  maxRetryDelayMs?: number
  /** Replaces the global fetch (tests, proxies, older runtimes). */
  fetch?: typeof fetch
}

export interface RequestOptions {
  /** Cancels the call, including any wait between retries. */
  signal?: AbortSignal
}

const RETRY_FALLBACK_MS = 1000

/** Seconds of a Retry-After header (delta-seconds or HTTP date). */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null || value.trim() === "") return undefined
  if (/^\d+$/.test(value.trim())) return Number(value.trim())
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000))
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error)
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason as Error)
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

async function readProblem(response: Response): Promise<Problem | undefined> {
  try {
    const body: unknown = await response.json()
    if (typeof body === "object" && body !== null && "status" in body) return body as Problem
  } catch {
    // not JSON: fall back to the status
  }
  return undefined
}

/** Client of the public /v1 API. */
export class TaxReformClient {
  readonly #apiKey: string
  readonly #baseUrl: string
  readonly #timeoutMs: number
  readonly #maxRetries: number
  readonly #maxRetryDelayMs: number
  readonly #fetch: typeof fetch

  constructor(options: ClientOptions) {
    if (!options.apiKey) throw new TypeError("apiKey is required")
    if (!options.baseUrl) throw new TypeError("baseUrl is required")
    this.#apiKey = options.apiKey
    this.#baseUrl = options.baseUrl.endsWith("/") ? options.baseUrl.slice(0, -1) : options.baseUrl
    this.#timeoutMs = options.timeoutMs ?? 30_000
    this.#maxRetries = Math.max(0, options.maxRetries ?? 2)
    this.#maxRetryDelayMs = options.maxRetryDelayMs ?? 60_000
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  /** The API key (prefix, environment, scopes) and the client company it belongs to. */
  me(options?: RequestOptions): Promise<Me> {
    return this.#request("GET", "/v1/me", undefined, options)
  }

  /** CBS, IBS and IS of one invoice by the official engine. */
  calculate(invoice: Invoice, options?: RequestOptions): Promise<Calculation> {
    return this.#post("/v1/calculations", invoice, options)
  }

  /** The IBSCBS XML group of an invoice, generated and validated by the official engine. */
  generateXml(body: GenerateXmlRequest, options?: RequestOptions): Promise<GeneratedXml> {
    return this.#post("/v1/xml/generate", body, options)
  }

  /** Validates an IBSCBS group (or a whole document) against the engine's XSD. */
  validateXml(body: ValidateXmlRequest, options?: RequestOptions): Promise<XmlValidation> {
    return this.#post("/v1/xml/validate", body, options)
  }

  #post<T>(path: string, body: unknown, options?: RequestOptions): Promise<T> {
    return this.#request("POST", path, JSON.stringify(body), options)
  }

  async #request<T>(
    method: "GET" | "POST",
    path: string,
    payload: string | undefined,
    options: RequestOptions = {},
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const response = await this.#send(method, path, payload, options.signal)
      if (response.ok) return (await response.json()) as T

      const requestId = response.headers.get("x-request-id") ?? undefined
      const retryAfter = parseRetryAfter(response.headers.get("retry-after"))
      const problem = await readProblem(response)
      if (response.status === 429) {
        const delay =
          retryAfter === undefined ? RETRY_FALLBACK_MS * 2 ** attempt : retryAfter * 1000
        if (attempt < this.#maxRetries && delay <= this.#maxRetryDelayMs) {
          await sleep(delay, options.signal)
          continue
        }
        throw new RateLimitError(429, problem, requestId, retryAfter)
      }
      throw new ApiError(response.status, problem, requestId, retryAfter)
    }
  }

  async #send(
    method: "GET" | "POST",
    path: string,
    payload: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs)
    const onAbort = () => controller.abort(signal?.reason)
    signal?.addEventListener("abort", onAbort, { once: true })
    try {
      return await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#apiKey}`,
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
          accept: "application/json, application/problem+json",
        },
        ...(payload === undefined ? {} : { body: payload }),
        signal: controller.signal,
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason as Error
      if (controller.signal.aborted) {
        throw new TimeoutError(`No answer from ${path} within ${this.#timeoutMs} ms`)
      }
      throw new NetworkError(`Request to ${path} failed`, { cause: error })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
    }
  }
}
