# 010 - Financial dashboard as a module of the product

- **Status:** accepted
- **Date:** 2026-11-30
- **Decided by:** Thales Reiser
- **Reference:** PNL track; painel-clientes ADR 004

## Context

`painel-clientes` was planned as a separate product: one static dashboard per client, built from the
files the client exports (CSV/XLSX), with Python ingestion, dbt + DuckDB models and Astro. It sells to
the same customer as this product, accounting offices, and needs what this product already has:
offices and members, clients with CNPJ, office branding, billing and Postgres with row-level security.
Thales wants one product. A public demo of the dashboard, with fictional data, is still built in
`painel-clientes` for the prospecting meetings on 2026-12-18.

## Options considered

Where the ingestion and dbt run:

1. **Daily scheduled job in GitHub Actions:** reads the uploaded files from Supabase Storage, runs the
   existing Python ingestion and dbt (DuckDB in memory) and loads the marts into Postgres. No cost;
   reuses the code as it is; refresh is daily.
2. **Python worker on Fly.io:** refresh minutes after an upload; one more app to run and pay for.
3. **Rewrite in TypeScript inside the API:** one language, but discards the connector and the dbt
   models (about 15 h more).

Where the code lives: (a) moved into this monorepo; (b) kept in `painel-clientes`.

How it is sold: (a) add-on per end client with an active dashboard; (b) included in every plan;
(c) decide later.

## Decision

- Option 1 for the pipeline, code moved into this monorepo under `pipelines/painel/`, sold as an
  add-on billed per end client with an active dashboard.
- Only the `financeiro` template is in scope; the `entregas` template was dropped.

## Consequences

- The dashboard is a set of pages under each client in the Nuxt app, following the Aurora visual
  direction ([ADR 006](006-visual-direction-aurora.md)); the separate visual-direction task of
  `painel-clientes` (WEB-01.3) is no longer needed.
- Login, offices, members and branding come from BE-01 and BE-02; Cloudflare Access per client is not
  used.
- Uploads go to a private Supabase Storage bucket per office; raw files are deleted after 90 days.
- Marts are plain Postgres tables keyed by office and client, protected by row-level security. A failed
  dbt test keeps the previous load (the job loads in one transaction).
- The job runs in this public repository with credentials in GitHub secrets; real files are processed
  on the runner and never committed. gitleaks and the fictional-data rule still apply.
- `dim_data` and any DuckDB-only SQL are rewritten to portable SQL before the move.
- `painel-clientes` keeps only the public demo and is archived after the move.
