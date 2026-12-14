// Code samples of the developer portal (FE-04.3). All data is fictional; the key is a placeholder.
// The full contract lives in the API's OpenAPI reference (`/docs`), never duplicated here.

export const SDK_PACKAGE = "@trs/sdk"

/** Base URL of the API without a trailing slash, as set in `runtimeConfig.public.apiUrl`. */
export function apiBase(apiUrl: string): string {
  return apiUrl.replace(/\/+$/, "")
}

/** Example invoice from the SDK README: fictional values, decimals as strings. */
const EXAMPLE_ITEM = `{
      "ncm": "84713012",
      "cst": "000",
      "cClassTrib": "000001",
      "taxBase": "1000.00",
      "quantity": "1",
      "unit": "UN",
      "nominalRates": { "cbs": "0.9", "ibsState": "0.1", "ibsMunicipal": "0" }
    }`

export function curlCalculation(apiUrl: string): string {
  return `curl -X POST ${apiBase(apiUrl)}/v1/calculations \\
  -H "Authorization: Bearer $TRS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
  "issuedAt": "2027-01-15T10:00:00-03:00",
  "uf": "SP",
  "municipalityCode": "3550308",
  "documentModel": 55,
  "items": [
    ${EXAMPLE_ITEM}
  ]
}'`
}

export function sdkCalculation(apiUrl: string): string {
  return `import { TaxReformClient } from "${SDK_PACKAGE}"

const client = new TaxReformClient({
  apiKey: process.env.TRS_API_KEY!,
  baseUrl: "${apiBase(apiUrl)}",
})

const result = await client.calculate({
  issuedAt: "2027-01-15T10:00:00-03:00",
  uf: "SP",
  municipalityCode: "3550308",
  documentModel: 55,
  items: [${EXAMPLE_ITEM.replace(/"(\w+)":/g, "$1:")}],
})
console.log(result.engine.version, result.totals)`
}

export const AUTH_HEADER = "Authorization: Bearer trs_test_0123456789ab_..."

export const PROBLEM_EXAMPLE = `HTTP/1.1 422 Unprocessable Entity
Content-Type: application/problem+json

{
  "type": "about:blank",
  "title": "Unprocessable Entity",
  "status": 422,
  "code": "LOCATION_MISSING",
  "detail": "Send uf and municipalityCode or set them in the client's fiscal profile.",
  "requestId": "0b8f9a52-3c1e-4d7a-9f2b-6e4c1a2d3b4c"
}`

/** Public `/v1` routes authenticated with an API key, with the scope each one needs. */
export const PUBLIC_ROUTES = [
  { id: "calculations", method: "POST", path: "/v1/calculations", scope: "calculations:write" },
  { id: "xmlGenerate", method: "POST", path: "/v1/xml/generate", scope: "xml:write" },
  { id: "xmlValidate", method: "POST", path: "/v1/xml/validate", scope: "xml:write" },
] as const

/** Documented problem `code`s with their HTTP status; the description key is `dev.errors.codes.<code>`. */
export const ERROR_CODES = [
  { code: "API_KEY_MISSING", status: 401 },
  { code: "API_KEY_INVALID", status: 401 },
  { code: "API_KEY_REVOKED", status: 401 },
  { code: "API_KEY_EXPIRED", status: 401 },
  { code: "API_KEY_SCOPE", status: 403 },
  { code: "REGIME_MISSING", status: 422 },
  { code: "REGIME_NOT_SUPPORTED", status: 422 },
  { code: "LOCATION_MISSING", status: 422 },
  { code: "LOCATION_MISMATCH", status: 422 },
  { code: "ENGINE_REJECTED", status: 422 },
  { code: "RATE_LIMIT_KEY", status: 429 },
  { code: "RATE_LIMIT_OFFICE", status: 429 },
] as const
