# Data map: where a client company's data lives (BE-05.1, RF-19)

Scope: data about a **client company** of an accounting office (the office is the controller under
LGPD; this platform is its processor). A client company is a legal entity, but its records may hold
personal data (sole-proprietor names, partners' data in the registry address, user ids of the
office staff who acted). Legal bases below are **proposals pending Thales** (see "Open decisions").

Export: `GET /v1/clients/:id/export`. Erasure: `POST /v1/clients/:id/erasure` (owner only, CNPJ
confirmation). Both are office-scoped by forced row-level security.

## Database (Supabase Postgres, forced RLS by `office_id`)

| Table | What | Retention | On erasure |
|---|---|---|---|
| `clients` | CNPJ, legal/trade name, address, CNAEs, registry status, notes | Until deleted | Deleted |
| `client_fiscal_profiles` | Regime, revenue, payroll, IRPJ/CSLL figures | Until deleted | Cascade |
| `client_sales_mix`, `client_creditable_purchases`, `client_st_products`, `client_state_benefits` | Fiscal profile lines | Until deleted | Cascade |
| `simulations` | Stored simulation inputs/results (engine tag, rule version) | Until deleted | Cascade |
| `api_keys` | Keys issued for the client (name, scopes, hash) | Until deleted/revoked | Cascade; hash never exported |
| `api_usage` | Request counts per key and window | Until deleted | Cascade via `api_keys` |
| `dashboard_client_mappings` | Column mapping of the client's files | Until deleted | Cascade |
| `dashboard_uploads` | Upload metadata (original file name, size, uploader id) | Row kept; file 90 days | Cascade |
| `dashboard_refresh_runs` | Pipeline runs | 90 days unless referenced (`pipeline/retencao.py`) | Cascade |
| `dashboard_monthly_results`, `dashboard_daily_cash_flow`, `dashboard_overdue_entries`, `dashboard_category_totals`, `dashboard_cash_balances` | Financial marts (amounts, counterparty names in overdue entries) | Replaced on each refresh | Cascade |
| `audit_events` | Actions on the client: ids, roles, field names only (allow-list, no free text) | Append-only, indefinite | **Kept** (office-scoped; holds the client id only) |

Office-level tables, not deleted with a client: `offices`, `office_logos`, `office_modules`,
`conta_azul_connections` (one encrypted OAuth token **per office**, ADR 011: it covers the office's
Conta Azul account, not a single client), better-auth tables (`auth_*`: staff users, not clients).

## Storage (Supabase Storage)

| Bucket | What | Retention | On erasure |
|---|---|---|---|
| `painel-<office_id>`, path `<client_id>/<upload_id>.<csv\|xlsx>` | Raw uploaded financial files (ADR 010) | 90 days (`expire-uploads-cli`) | Deleted before the DB rows |

## Logs and monitoring

| Where | What | Retention |
|---|---|---|
| API request logs (Fly.io / stdout) | Route pattern, status, request id; client routes never log the URL, CNPJ or names | Provider default (to confirm) |
| Sentry | Errors scrubbed by `scrubEvent` (no bodies, no PII) | Sentry plan default (to confirm) |
| GitHub Actions logs/artifacts | Engine builds only; no client data | 14 days |

## External processors

| Processor | Data | Purpose |
|---|---|---|
| Supabase (Postgres, Storage) | All of the above | Hosting (ADR 007/008) |
| Fly.io | Requests in transit, logs | API hosting |
| BrasilAPI | CNPJ sent on lookup; public registry data returned and cached | Registry fill (RF-02) |
| Conta Azul | Office's account data read by the daily job | Dashboard source (ADR 011) |
| Sentry | Scrubbed error events | Monitoring |
| Domínio local connector (ADR 014) | Runs at the office; data reaches us only through the API | Import |

Backups: Supabase point-in-time backups keep deleted rows until they roll off (plan dependent);
erasure does not reach them.

## Open decisions (Thales)

1. Legal basis per purpose: contract performance (art. 7 V) for the service, legitimate interest /
   legal obligation (art. 7 II) for the audit log.
2. Whether anything must outlive an erasure for billing (usage totals) or tax law (5 years,
   CTN art. 173/195) on our side, or only on the office's side as controller.
3. Backup roll-off window to state in the privacy notice.
4. Whether `DELETE /v1/clients/:id` should become the owner-only erasure (it leaves Storage files
   today; see PR of BE-05.1).
