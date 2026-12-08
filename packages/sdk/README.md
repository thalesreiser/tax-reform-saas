# @trs/sdk

TypeScript client for the public tax reform API: CBS, IBS and IS of an invoice by the official
Receita Federal engine, and the IBSCBS XML group. Zero runtime dependencies; it uses `fetch`, so it
runs on Node.js 18+, Deno, Bun and browsers.

> Results are **estimates** while reference rates are provisional (`estimate: true`).

## Install

```sh
npm install @trs/sdk
```

The package name and registry are not final yet.

## Calculate an invoice

All data below is fictional.

```ts
import { ApiError, TaxReformClient } from "@trs/sdk"

const client = new TaxReformClient({
  apiKey: process.env.TRS_API_KEY!, // key of a client company, created in the web app
  baseUrl: "https://api.example.com",
})

try {
  const result = await client.calculate({
    issuedAt: "2027-01-15T10:00:00-03:00",
    uf: "SP",
    municipalityCode: "3550308",
    documentModel: 55,
    items: [
      {
        ncm: "84713012",
        cst: "000",
        cClassTrib: "000001",
        taxBase: "1000.00",
        quantity: "1",
        unit: "UN",
        nominalRates: { cbs: "0.9", ibsState: "0.1", ibsMunicipal: "0" },
      },
    ],
  })
  console.log(result.engine.version, result.totals)
} catch (error) {
  if (error instanceof ApiError) {
    console.error(error.status, error.code, error.requestId, error.message)
  } else {
    throw error
  }
}
```

`uf`, `municipalityCode` and the regime default to the client's fiscal profile.

## XML

```ts
const { xml, validation } = await client.generateXml({ ...invoice, documentType: "nfe" })
const check = await client.validateXml({ documentType: "nfe", xml })
```

## Decimals

Amounts and rates are **decimal strings** in both directions (`"1000.00"`), never JSON numbers.
Do not convert them with `Number()`; use a decimal library if you need arithmetic.

## Errors

| Class            | When                                                                          |
| ---------------- | ----------------------------------------------------------------------------- |
| `ApiError`       | The API answered 4xx/5xx. `status`, `code`, `requestId`, `problem` (RFC 9457) |
| `RateLimitError` | 429 after the retries were used up. `retryAfter` in seconds                   |
| `TimeoutError`   | No answer within `timeoutMs`                                                  |
| `NetworkError`   | The request did not reach the API                                             |

All extend `TaxReformError`. Quote `requestId` when asking for support.

## Options

| Option            | Default        | Meaning                                                       |
| ----------------- | -------------- | ------------------------------------------------------------- |
| `apiKey`          | required       | Sent as `Authorization: Bearer <key>`                         |
| `baseUrl`         | required       | API origin, without `/v1`                                     |
| `timeoutMs`       | `30000`        | Per attempt                                                   |
| `maxRetries`      | `2`            | Retries after a 429, waiting `Retry-After` (or 1 s, 2 s, ...) |
| `maxRetryDelayMs` | `60000`        | A longer `Retry-After` fails at once with `RateLimitError`    |
| `fetch`           | global `fetch` | Custom fetch (proxy, tests)                                   |

Every method also takes `{ signal }` to cancel the call.

## Versioning

The SDK targets `/v1`. See the [versioning policy](../../docs/api/versioning-policy.md): new response
fields may appear at any time, so do not rely on exhaustive checks of response objects.
