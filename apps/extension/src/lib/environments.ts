/** API environments the extension can talk to; each accepts only keys with its own marker. */
export type Environment = "test" | "live"

export const ENVIRONMENTS: readonly Environment[] = ["test", "live"]

export const ENVIRONMENT_LABELS: Record<Environment, string> = {
  test: "Teste (homologação)",
  live: "Produção",
}

/** Staging API, which accepts `trs_test_` keys. */
export const DEFAULT_TEST_URL = "https://trs-tax-api.fly.dev"

export type ApiUrls = Record<Environment, string | undefined>

interface UrlSource {
  WXT_API_URL_TEST?: string
  WXT_API_URL_LIVE?: string
}

/** Origins per environment from build variables; an empty or invalid value disables it. */
export function resolveApiUrls(source: UrlSource): ApiUrls {
  return {
    test: toOrigin(source.WXT_API_URL_TEST) ?? DEFAULT_TEST_URL,
    live: toOrigin(source.WXT_API_URL_LIVE),
  }
}

function toOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.origin : undefined
  } catch {
    return undefined
  }
}

/** Match patterns for the manifest's host_permissions: only the configured API origins. */
export function apiHostPermissions(urls: ApiUrls): string[] {
  return Object.values(urls)
    .filter((url): url is string => url !== undefined)
    .map((url) => `${url}/*`)
}

/** Same format the API issues (BE-03.1): `trs_<env>_<12 hex>_<43 base64url>`. */
const KEY_PATTERN = /^trs_(live|test)_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/

/** Environment marked in the key, or undefined when it is not a well-formed key. */
export function keyEnvironment(key: string): Environment | undefined {
  const match = KEY_PATTERN.exec(key)
  return match ? (match[1] as Environment) : undefined
}

/** Non-secret start of the key (`trs_test_0123456789ab`), safe to show. */
export function keyPrefix(key: string): string {
  return key.split("_").slice(0, 3).join("_")
}
