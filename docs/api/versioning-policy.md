# Public API versioning and deprecation policy

Status: **proposal, pending Thales's decision (DEC-06)**. Task: BE-03.6. Requirement: RNF-10.

This policy covers the public API: routes under `/v1` authenticated with an API key (today
`POST /v1/calculations`; BE-03.4 adds the XML routes). Routes used only by the web app with a session
are internal and may change with the app.

## Reference

- OpenAPI 3.1 document: `GET /openapi.json`, generated from the route schemas.
- Human-readable reference: `GET /docs`, rendered from the same document.
- Every public route has a description, a request example with fictional data, the security scheme
  and every error response (problem details, RFC 9457).

## Versions

- The **major version is in the path** (`/v1`, `/v2`). Only breaking changes create a new major.
- `info.version` of the OpenAPI document is the release version of the API (`APP_VERSION`); it
  changes with every deploy and is not part of the contract.
- Results also carry `engine.version` and `dataVersion`: the official engine and its data can
  change values without a new API version. That is a change of tax data, not of the contract.

## What is not breaking (ships in the current major, no notice)

- A new route, a new optional request field, a new response field.
- A new value in a field documented as open (`code` of a problem, `engineStatus`).
- A new error `code` within an already documented HTTP status.
- Looser validation (a limit raised, a format accepted).
- Rate limit changes within the published plan limits.

Clients must ignore unknown response fields and must not depend on field order.

## What is breaking (needs a new major)

- Removing or renaming a route, a field or an enum value.
- Making an optional request field required, or stricter validation of an existing field.
- Changing a field's type, format or meaning (for example decimal text to number).
- Changing the authentication scheme or the scopes a route requires.

## Deprecation

1. The decision follows CLAUDE.md ("API contract"): Thales approves and an ADR records it.
2. The deprecated version or route answers with `Deprecation` (RFC 9745) and `Sunset` (RFC 8594)
   headers and a `Link` to the migration guide; the OpenAPI document marks it `deprecated: true`.
3. Offices with keys that called it in the last 90 days are notified by e-mail at the announcement,
   3 months before and 2 weeks before the sunset date.
4. **Minimum window: 12 months** between the announcement and the sunset. At most two majors run at
   the same time.
5. After the sunset the route answers `410 Gone` with problem details for 3 months, then `404`.

Security fixes may shorten the window; the notice then explains why.

## Changelog

Every change to the public contract is listed in the release notes of the version tag on `main`,
grouped as added, deprecated and removed.

## Decision needed (DEC-06)

| Option | Pros | Cons |
|---|---|---|
| A. 12-month window, path major (recommended) | Matches ERP release cycles of offices; simple for SDKs | Two majors may run in parallel for a year |
| B. 6-month window, path major | Less maintenance | Short for partner ERPs with yearly releases |
| C. Date-based versions in a header (Stripe style) | Fine-grained changes | Complex for a small team and for the SDKs |
