import type { Problem } from "./types.js"

/** Base class of every error thrown by the SDK. */
export class TaxReformError extends Error {
  override name = "TaxReformError"
}

/** The API answered with an error status; `problem` is its problem details body. */
export class ApiError extends TaxReformError {
  override name = "ApiError"
  readonly status: number
  /** Machine-readable reason, e.g. LOCATION_MISSING; undefined when the API sent none. */
  readonly code: string | undefined
  /** Quote it when asking for support. */
  readonly requestId: string | undefined
  readonly problem: Problem | undefined
  /** Seconds from the Retry-After header (429), when present. */
  readonly retryAfter: number | undefined

  constructor(
    status: number,
    problem: Problem | undefined,
    requestId?: string,
    retryAfter?: number,
  ) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`)
    this.status = status
    this.problem = problem
    this.code = problem?.code
    this.requestId = problem?.requestId ?? requestId
    this.retryAfter = retryAfter
  }
}

/** 429 after the retries were used up. */
export class RateLimitError extends ApiError {
  override name = "RateLimitError"
}

/** No answer within the configured timeout. */
export class TimeoutError extends TaxReformError {
  override name = "TimeoutError"
}

/** The request did not reach the API (DNS, TLS, connection reset). */
export class NetworkError extends TaxReformError {
  override name = "NetworkError"
}
