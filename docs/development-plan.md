# Development plan

Work breakdown in nine tracks: **structural (EST), tax engines (MOT), API (BE), web (FE), extension
(EXT), financial dashboard (PNL), financial reports (REL), Domínio connector (DOM) and business (NEG)**. Each task is one Trello card (pt-BR) and, when it changes the
repository, one pull request. Estimates are hours of focused work. The stack is in
[ADR 001](adr/001-stack.md); pending items are in [03 - Open questions](03-open-questions.md).

**Release cut:** go-live (NEG-01.5) needs every **M** task. **S** tasks ship right after launch.

| Track | Tasks | Total | Needed for launch (M) |
|---|---|---|---|
| Structural | 10 | 33 h | 33 h |
| Tax engines | 22 | 109 h | 103 h |
| API | 24 | 96 h | 91 h |
| Web | 17 | 74 h | 74 h |
| Extension | 6 | 29 h | 29 h |
| Financial dashboard | 15 | 54 h | 44 h |
| Financial reports | 9 | 28 h | 0 h |
| Domínio connector | 18 | 70 h | 0 h |
| Business | 5 | 14 h | 14 h |
| **Total** | **126** | **507 h** | **388 h** |

At 25 h per week the M scope takes about 15.5 weeks; at 20 h per week, 19.5 weeks (Q-03). The PNL track adds 44 h of M work. The wider comparison scope of [ADR 012](adr/012-wider-comparison-scope.md) (IRPJ, CSLL, CPP, and ICMS-ST, DIFAL and state benefits for RS and SP) added 47 h of M work on 2026-12-04. The core-and-add-ons decision of
[ADR 013](adr/013-core-and-add-on-modules.md) added the module entitlement (BE-04.3, 3 h of M work)
and the REL track (28 h, all S, after launch) on 2026-12-04. The Domínio local connector of
[ADR 014](adr/014-dominio-local-connector.md) added the DOM track (70 h, all S, after launch) on
2026-12-04.

## Process
- **Definition of Ready:** requirement and acceptance criterion written, dependencies done (tasks,
  questions, decisions), estimate set. Only ready cards go to *Pronto*.
- **Definition of Done:** the PR template checklist plus the card's sub-tasks ticked; CI green.
- **Flow:** Backlog → Pronto → Em andamento → Revisão (PR open) → Concluído (merged).
- **Accountant gate:** tasks marked *(validation)* end with a review session with the partner
  accountant; their golden cases become tests that block merges.
- **Who decides:** design, UI, UX, tax rules, API contract breaks, security, infrastructure and cost
  go to Thales with options and a recommendation, and end in an ADR. Routine implementation choices
  are listed in the PR.
- Every card gets dated comments at start, PR opened and completion.

## Milestones

| Week | Milestone | Main tasks |
|---|---|---|
| 1-2 | Foundation: monorepo, CI, official engines running in staging | EST-01, EST-02, MOT-01.1-01.3, BE-01 |
| 3-5 | Accountant dashboard on real data | BE-02.1-02.3, FE-01, FE-02.1-02.3 |
| 4-10 | Current-tax engine (consumption, income and payroll; ICMS-ST, DIFAL and benefits for RS and SP) and simulator, validated by the accountant | MOT-02, MOT-03, BE-02.4-02.6, FE-03 |
| 8-10 | Public API and SDK | BE-03, MOT-01.4-01.5 |
| 10-12 | Extension, billing, beta and go-live | EXT-01, BE-04, BE-05, FE-04, NEG-01 |

## Structural

### EST-01 - Repository foundation (10 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| EST-01.1 | Vision, requirements, plan, stack ADR and Trello board | — | M | 4 h | — |
| EST-01.2 | Monorepo and tooling | RNF-08 | M | 4 h | EST-01.1 |
| EST-01.3 | Contributor rules, templates and branch protection | RNF-08 | M | 2 h | EST-01.2 |

- **EST-01.2** pnpm workspaces and Turborepo · Node 24 pinned · strict TypeScript base · ESLint and Prettier · commitlint · `apps/` and `packages/` skeleton
- **EST-01.3** CLAUDE.md · PR template · CODEOWNERS and Dependabot · fictional-data rule for fixtures · `main` and `develop` protected

### EST-02 - CI and security (9 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| EST-02.1 | CI pipeline | RNF-08 | M | 4 h | EST-01.2 |
| EST-02.2 | Security automation | RNF-02 | M | 2 h | EST-02.1 |
| EST-02.3 | API container image | RNF-02 | M | 3 h | BE-01.1 |

- **EST-02.1** Lint, typecheck, unit tests, build with Turborepo cache · Postgres service for integration tests · required checks
- **EST-02.2** gitleaks · dependency audit · CodeQL · SECURITY.md
- **EST-02.3** Multi-stage Dockerfile · non-root · image scan

### EST-03 - Infrastructure (14 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| EST-03.1 | Accounts and environments (manual, Thales) | — | M | 3 h | — |
| EST-03.2 | Deploy pipeline: web previews and API + engines staging | RNF-08 | M | 5 h | EST-03.1, EST-02.3, MOT-01.2 |
| EST-03.3 | Observability | RNF-09 | M | 3 h | EST-03.2 |
| EST-03.4 | Backups and production readiness checklist | RNF-02 | M | 3 h | EST-03.3 |

- **EST-03.1** Fly.io account and CLI login · apps `trs-tax-api`, `trs-engine-rr`, `trs-engine-sn` in `gru` · Supabase project in `sa-east-1` · Cloudflare · domain (ADR 008)
- **EST-03.2** Cloudflare PR preview · `fly.toml` per app (engines private, auto stop/start) · deploy workflow from GHCR with per-app tokens · API secrets · migrations on deploy
- **EST-03.3** Structured logs · Sentry (web, API, extension) · uptime checks
- **EST-03.4** Postgres backups and restore test · runbook · rollback

## Tax engines

### MOT-01 - Official engines (18 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| MOT-01.1 | Spike: build both engines in CI from a pinned tag | RNF-01 | M | 5 h | EST-02.1 |
| MOT-01.2 | Engine images on GHCR with health checks | RNF-01 | M | 4 h | MOT-01.1 |
| MOT-01.3 | Typed engine client | RNF-01 | M | 3 h | MOT-01.2 |
| MOT-01.4 | Upstream watcher | RNF-01 | M | 3 h | MOT-01.5 |
| MOT-01.5 | Golden contract tests against the engines | RNF-06 | M | 3 h | MOT-01.3 |

- **MOT-01.1** Flyway database generation · Java 25 build · memory and start-up time measured · decision record of results
- **MOT-01.2** One image per engine · offline profile · `/versao` exposed · compose for CI
- **MOT-01.3** `packages/engine-client` generated from the engines' OpenAPI · decimal parsing · error mapping
- **MOT-01.4** Weekly workflow checks new tags and opens a bump PR with the changelog
- **MOT-01.5** Upstream examples (`docs/exemplos.md`) as fixtures · run in CI with the engine containers

### MOT-02 - Current-tax engine (71 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| MOT-02.1 | Domain model and versioned rule tables | RNF-04, RNF-05 | M | 3 h | EST-01.2 |
| MOT-02.2 | Simples Nacional | RF-04, RF-23 | M | 7 h | MOT-02.1 |
| MOT-02.3 | PIS and Cofins | RF-04 | M | 5 h | MOT-02.1 |
| MOT-02.4 | ICMS | RF-04 | M | 5 h | MOT-02.1 |
| MOT-02.5 | ISS | RF-04 | M | 2 h | MOT-02.1 |
| MOT-02.6 | IPI | RF-21 | S | 2 h | MOT-02.1 |
| MOT-02.7 | Validation with the accountant (validation) | RNF-06 | M | 10 h | MOT-02.2-02.5, MOT-02.8-02.13, Q-06 |
| MOT-02.8 | IRPJ and CSLL - Lucro Presumido | RF-23 | M | 5 h | MOT-02.1 |
| MOT-02.9 | IRPJ and CSLL - Lucro Real | RF-23 | M | 6 h | MOT-02.1 |
| MOT-02.10 | CPP on payroll | RF-23 | M | 4 h | MOT-02.1 |
| MOT-02.11 | ICMS-ST for RS and SP | RF-22 | M | 8 h | MOT-02.4 |
| MOT-02.12 | DIFAL for RS and SP | RF-22 | M | 4 h | MOT-02.4 |
| MOT-02.13 | State benefits for RS and SP | RF-22 | M | 6 h | MOT-02.4 |
| MOT-02.14 | ICMS-ST, DIFAL and benefits for the next UF (one card per UF) | RF-22 | S | 4 h | MOT-02.11-02.13 |

- **MOT-02.1** `packages/tax-legacy` · decimal.js · tables keyed by validity date · ADR on the model
- **MOT-02.2** Annexes I-V · brackets and effective rate · factor R · DAS split by tax, keeping the IRPJ, CSLL and CPP shares for the comparison · CPP outside the DAS for annex IV
- **MOT-02.3** Cumulative (Presumido) and non-cumulative (Real) with credits on purchases
- **MOT-02.4** Internal rate per UF · interstate 4/7/12% · notice when ST, DIFAL or a benefit applies in a UF not yet covered
- **MOT-02.5** Municipal rate informed, bounded 2-5%
- **MOT-02.7** Golden cases spreadsheet per regime · cases turned into tests · review session · fixes · includes IRPJ/CSLL/CPP and the RS and SP ICMS-ST, DIFAL and benefit cases
- **MOT-02.8** Presumption percentages by activity · IRPJ 15% plus 10% surcharge over R$ 60 thousand per quarter · CSLL 9% · quarterly calculation
- **MOT-02.9** Accounting profit informed with additions and exclusions · IRPJ 15% plus 10% surcharge · CSLL 9% (other rates for financial institutions recorded, not computed) · loss carryforward limited to 30% · annual estimate and quarterly · no LALUR bookkeeping
- **MOT-02.10** CPP 20% on payroll · RAT 1-3% with FAP · third-party contributions by FPAS · payroll tax relief (CPRB) where the law still allows it, with its phase-out
- **MOT-02.11** RS and SP ST product lists by NCM/CEST · MVA (original and adjusted for interstate) · ST base and amount · source of each table recorded and versioned
- **MOT-02.12** EC 87/2015 · sales to non-contributors (rate split) and contributor use and consumption · RS and SP as origin or destination · FCP where it applies
- **MOT-02.13** Catalogue of the main RS and SP benefits: reduced base, presumed credit, exemption · applied when the fiscal profile declares the benefit · legal reference per benefit
- **MOT-02.14** Same as MOT-02.11-02.13 for one more UF, in the order the beta offices need

### MOT-03 - Transition and simulation (20 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| MOT-03.1 | Transition schedule 2026-2033 | RF-04, RNF-05 | M | 4 h | MOT-02.1 |
| MOT-03.2 | Simulation orchestrator | RF-04, RF-05, RF-06, RF-23 | M | 10 h | MOT-03.1, MOT-01.3, MOT-02.2-02.5, MOT-02.8-02.13 |
| MOT-03.2c | Stored result: engine base, rate and memory, legal source per line, Simples DAS details | RF-07, RNF-05 | M | 5 h | MOT-03.2, BE-02.4 |
| MOT-03.3 | Simulator validation with the accountant (validation) | RNF-06 | M | 6 h | MOT-03.2, MOT-02.7 |

- **MOT-03.1** CBS/IBS test rates 2026 · CBS from 2027 and end of PIS/Cofins · ICMS/ISS reduction 2029-2032 · full IBS 2033 · source of each number recorded
- **MOT-03.2** `packages/simulation` · profile → yearly scenarios · current taxes + official engine · Simples vs Lucro Presumido vs Lucro Real vs Simples with IBS/CBS outside the DAS · consumption, income and payroll taxes shown separately and in total · credits for the buyer
- **MOT-03.3** Three reference companies simulated with the accountant · differences explained or fixed

## API

### BE-01 - Foundation (15 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| BE-01.1 | Fastify app | RNF-10 | M | 4 h | EST-01.2 |
| BE-01.2 | Database schema with row-level security | RNF-02 | M | 5 h | BE-01.1 |
| BE-01.3 | Auth, offices, roles and invitations | RF-01 | M | 6 h | BE-01.2 |

- **BE-01.1** Config validation · `/health` · OpenAPI 3.1 · problem details · request IDs · logs
- **BE-01.2** Drizzle schema and migrations · RLS by office · test helpers
- **BE-01.3** better-auth organizations · owner and accountant roles · invitation e-mail · rate-limited login

### BE-02 - Accountant domain (30 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| BE-02.1 | Office settings and members | RF-01 | M | 3 h | BE-01.3 |
| BE-02.2 | Clients with CNPJ lookup | RF-02 | M | 4 h | BE-01.3 |
| BE-02.3 | Fiscal profile | RF-03 | M | 5 h | BE-02.2 |
| BE-02.3b | Fiscal profile: payroll, profit, ST and benefits | RF-03, RF-22, RF-23 | M | 3 h | BE-02.3 |
| BE-02.3c | Fiscal profile: municipal ISS rate (2-5 %, LC 116/2003) read by the simulation | RF-03, RF-04 | M | 3 h | BE-02.4 |
| BE-02.4 | Simulations: run, store, compare | RF-04-RF-07 | M | 5 h | BE-02.3b, MOT-03.2 |
| BE-02.4b | Compare: year status per simulation (additive) | RF-05 | M | 2 h | BE-02.4 |
| BE-02.5 | PDF report with office branding | RF-08 | M | 5 h | BE-02.4 |
| BE-02.6 | Share link for the business owner | RF-09 | M | 3 h | BE-02.4 |
| BE-02.7 | Audit log | RF-18 | M | 2 h | BE-01.2 |

### BE-03 - Public API (30 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| BE-03.1 | API keys per client | RF-10 | M | 4 h | BE-02.2, Q-08 |
| BE-03.2 | Rate limit and usage metering | RF-14 | M | 4 h | BE-03.1 |
| BE-03.3 | Invoice calculation endpoint | RF-11, RNF-03 | M | 5 h | BE-03.1, MOT-01.3, BE-02.3 |
| BE-03.4 | XML group generation and validation endpoints | RF-12 | M | 3 h | BE-03.3 |
| BE-03.5 | Reference data endpoints with cache | RF-13 | M | 3 h | MOT-01.3 |
| BE-03.6 | Public docs and versioning policy | RNF-10 | M | 2 h | BE-03.3 |
| BE-03.7 | TypeScript SDK | RF-15 | M | 4 h | BE-03.6 |
| BE-03.8 | PHP SDK | RF-20 | S | 5 h | BE-03.7 |
| BE-03.9 | `GET /v1/me`: client and scopes of the API key | RF-10, RF-16 | M | 3 h | BE-03.1 |

- **BE-03.1** Hashed keys · scopes (calculate, xml, reference) · rotation and revocation
- **BE-03.3** `POST /v1/calculations` · defaults from the profile · engine selection by regime · calculation memory in the response · p95 measured
- **BE-03.7** Generated from OpenAPI · published to npm · examples
- **BE-03.9** Any valid key, no scope · key prefix, environment, scopes · client display name and masked CNPJ only (privacy decision pending) · used by the extension connection test (EXT-01.2) · SDK `me()`

### BE-04 - Billing (14 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| BE-04.1 | Plans and subscriptions with Asaas | RF-17 | M | 8 h | BE-01.3, Q-02 |
| BE-04.2 | Plan limits enforcement | RF-17 | M | 3 h | BE-04.1, BE-03.2 |
| BE-04.3 | Module entitlement: per-office flags gating the dashboard and reports routes and UI | RF-25 | M | 3 h | BE-02.2 |

- **BE-04.3:** flags per office and module (`painel`, `relatorios`), checked by the API routes and the
  Nuxt route middleware and navigation ([ADR 013](adr/013-core-and-add-on-modules.md)). Set manually
  by Thales until PNL-04.1 links them to the subscription; does not wait for BE-04.1.

### BE-05 - LGPD and security (7 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| BE-05.1 | Data map, export and deletion per client | RF-19 | M | 4 h | BE-02.4 |
| BE-05.2 | Security review (OWASP API Top 10) | RNF-02 | M | 3 h | BE-03.4 |

## Web (Nuxt 4)

### FE-01 - Foundation (13 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| FE-01.1 | Nuxt 4 app | RNF-07 | M | 4 h | EST-01.2 |
| FE-01.2 | Visual direction (decision, Thales) | RNF-07 | M | 4 h | FE-01.1, DEC-03 |
| FE-01.3 | Auth screens | RF-01 | M | 5 h | FE-01.2, BE-01.3 |

### FE-02 - Accountant dashboard (25 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| FE-02.1 | Dashboard home | — | M | 5 h | FE-01.3 |
| FE-02.2 | Client list and creation with CNPJ autofill | RF-02 | M | 4 h | FE-02.1, BE-02.2 |
| FE-02.3 | Fiscal profile wizard | RF-03 | M | 8 h | FE-02.2, BE-02.3, BE-02.3b |
| FE-02.4 | Office settings, members, branding and API keys | RF-01, RF-10 | M | 5 h | FE-02.1, BE-03.1 |
| FE-02.5 | Billing pages | RF-17 | M | 3 h | FE-02.4, BE-04.1 |

### FE-03 - Simulator (21 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| FE-03.1 | Simulation form | RF-04 | M | 5 h | FE-02.3 |
| FE-03.2 | Results: yearly chart and breakdown per tax | RF-04, RF-07 | M | 6 h | FE-03.1, BE-02.4 |
| FE-03.3 | Scenario comparison | RF-05 | M | 4 h | FE-03.2 |
| FE-03.4 | Business owner share view (mobile-first) | RF-09 | M | 4 h | FE-03.2, BE-02.6 |
| FE-03.5 | Calculation memory and disclaimers | RF-07 | M | 2 h | FE-03.2 |

### FE-04 - Public pages (15 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| FE-04.1 | Landing page and pricing | — | M | 5 h | FE-01.2, Q-02 |
| FE-04.2 | Terms and privacy pages | RF-19 | M | 1 h | NEG-01.3 |
| FE-04.3 | Developer portal (docs, SDK, sandbox key) | RF-15 | M | 4 h | BE-03.6 |
| FE-04.4 | Onboarding flow for a new office | RF-01 | M | 5 h | FE-02.5 |

## Extension (WXT)

### EXT-01 - Invoice issuer extension (29 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| EXT-01.1 | Spike: map the Emissor Nacional da NFS-e invoice form | RF-16 | M | 5 h | — |
| EXT-01.2 | WXT scaffold, sign-in with API key, options page | RF-16 | M | 5 h | EXT-01.1, BE-03.1 |
| EXT-01.3 | Read the form, call the API, show the result panel | RF-16 | M | 6 h | EXT-01.2, BE-03.3 |
| EXT-01.4 | Fill the IBS/CBS fields and show validation errors | RF-16 | M | 6 h | EXT-01.3 |
| EXT-01.5 | Resilience: remote selectors, failure telemetry, copy-paste fallback | RF-16 | M | 4 h | EXT-01.4 |
| EXT-01.6 | Publish to Chrome Web Store and Edge Add-ons | RF-16 | M | 3 h | EXT-01.5, Q-01 |

## Financial dashboard (PNL)

The financial dashboard of `painel-clientes` becomes a module of this product
([ADR 010](adr/010-dashboard-module.md)). The accountant maps a client's spreadsheet columns once,
uploads the exported files, and a daily job loads the results into the client's dashboard. Requirements
RF-03, RF-05, RF-07, RNF-04 and RN-01 of `painel-clientes` carry over. RN-01 (cash or accrual basis,
Q-02 there) is closed by [ADR 013](adr/013-core-and-add-on-modules.md): the dashboard keeps the cash
basis (`regime = caixa`), and the REL module shows both bases. Target: January 2027, after BE-02.2 and FE-01.3.

### PNL-01 - Foundation (10 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| PNL-01.1 | Move `pipeline/` and `dbt/` into `pipelines/painel/`, Python job in CI | — | M | 4 h | EST-02.1 |
| PNL-01.2 | Tables for mapping, uploads and marts, keyed by office and client, with RLS | — | M | 4 h | BE-02.2 |
| PNL-01.3 | Portable SQL (`dim_data`, marts) and loader from DuckDB to Postgres | — | M | 2 h | PNL-01.1 |

### PNL-02 - Ingestion (14 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| PNL-02.1 | Column-mapping config per client, validated with the shared schema | — | M | 3 h | PNL-01.2 |
| PNL-02.2 | Upload to a private Storage bucket per office, 90-day retention | — | M | 4 h | PNL-01.2 |
| PNL-02.3 | Daily scheduled job: ingest, `dbt build`, load in one transaction | — | M | 5 h | PNL-01.3, PNL-02.2 |
| PNL-02.4 | Failure alert, last-refresh date and stale-data warning | — | M | 2 h | PNL-02.3 |

### PNL-03 - Web (24 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| PNL-03.1 | Chart and KPI components with vue-echarts in the Aurora style | — | M | 4 h | FE-01.2 |
| PNL-03.2 | Financial dashboard page per client | — | M | 6 h | PNL-03.1, PNL-02.3 |
| PNL-03.3 | Period filter and print/PDF version | — | M | 3 h | PNL-03.2 |
| PNL-03.4 | Mapping and upload screens for the accountant | — | M | 4 h | PNL-02.1, PNL-02.2 |
| PNL-03.5 | Office white label on the dashboard: logo and name from the office branding | RF-08 | S | 3 h | PNL-03.2, FE-02.4 |
| PNL-03.6 | Monthly dashboard summary by e-mail to the end client | — | S | 4 h | PNL-03.2 |

### PNL-04 - Business (6 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| PNL-04.1 | Per-office add-on billing: flat price per module (dashboard, reports, bundle; ADR 015) linked to the entitlement flags | RF-17 | S | 3 h | BE-04.1, BE-04.3 |
| PNL-04.2 | Data processing terms cover uploaded files | — | M | 1 h | NEG-01.3 |
| PNL-04.3 | Demo office with fictional data; retire the Astro demo | — | M | 2 h | PNL-03.2 |

- **PNL-01.1:** chart option builders and pt-BR formatting from `painel-clientes` (plain TypeScript)
  move to the web app; the ingestion and dbt models move unchanged.
- **PNL-02.3:** GitHub Actions cron in this repository, credentials in secrets, files processed on the
  runner and never committed; a failing dbt test keeps the previous load (RNF-04 of `painel-clientes`).
  Conta Azul OAuth tokens per office are read at run time from an encrypted Postgres column, not
  from GitHub secrets ([ADR 011](adr/011-conta-azul-token-storage.md)).
- **PNL-03.5:** from WEB-02.4 of `painel-clientes`. Decided on 2026-11-30: the office colour is used
  on the logo and name in the header; everything else follows Aurora. Updated on 2026-12-01: the
  office colour is also the main colour of the dashboard charts (Resultado and the realised cash
  line), falling back to the Aurora violet when it is below 3:1 against the page background of the
  current colour mode.
- **PNL-04.1:** rewritten on 2026-12-04 ([ADR 013](adr/013-core-and-add-on-modules.md)): add-ons are
  billed per office, not per end client. Prices decided on 2026-12-04 as fractions of the minimum
  wage ([ADR 015](adr/015-pricing.md)); the extra band price is still open under Q-02.
- **PNL-03.6:** from INT-02.1 (RF-10) of `painel-clientes`. Needs a transactional e-mail provider,
  which is Thales's decision.

## Financial reports (REL)

The Relatórios financeiros add-on ([ADR 013](adr/013-core-and-add-on-modules.md)): per client, the
DRE by competência and the realised cash flow (regime de caixa) side by side, from the same data
sources as the dashboard (uploaded CSV/XLSX files with column mapping, Conta Azul,
[ADR 011](adr/011-conta-azul-token-storage.md), and Domínio, [ADR 014](adr/014-dominio-local-connector.md)). Separate from the dashboard; billed per office.
Priority S: ships after launch, once the PNL track is in production.

### REL-01 - Data (12 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| REL-01.1 | DRE layout and category-to-line mapping *(validation)* | RF-24 | S | 3 h | PNL-02.1, Q-06 |
| REL-01.2 | dbt mart for the monthly DRE by competência, reusing the `pipelines/painel/` staging and intermediate models | RF-24 | S | 4 h | REL-01.1, PNL-01.3 |
| REL-01.3 | dbt mart for the monthly realised cash flow by category and account, reusing `fct_fluxo_caixa_diario` | RF-24 | S | 2 h | PNL-01.3 |
| REL-01.4 | Report tables in Postgres with RLS, loaded by the daily job in the same transaction | RF-24 | S | 3 h | REL-01.2, REL-01.3, PNL-02.3 |

### REL-02 - API (3 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| REL-02.1 | Report routes per client under RLS, checked against the `relatorios` entitlement | RF-24, RF-25 | S | 3 h | REL-01.4, BE-04.3 |

### REL-03 - Web (11 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| REL-03.1 | Reports page per client: DRE and cash flow side by side, Aurora style | RF-24 | S | 6 h | REL-02.1, PNL-03.1 |
| REL-03.2 | Period filter and print/PDF version | RF-24 | S | 3 h | REL-03.1 |
| REL-03.3 | Entitlement gating in the UI: module entry in the client navigation, locked state when not enabled | RF-25 | S | 2 h | REL-03.1, BE-04.3 |

### REL-04 - Business (2 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| REL-04.1 | Reports for the demo office with fictional data | — | S | 2 h | REL-03.1, PNL-04.3 |

- **REL-01.1:** the partner accountant approves the DRE lines and the mapping of the dashboard
  categories to them; the approved example becomes a dbt test that blocks merges.
- **REL-01.2:** both bases come from one run: the DRE uses `dt_competencia` (falling back to
  `dt_vencimento`) regardless of the dashboard's `regime` var, which stays `caixa`.
- **REL-03.1:** layout and copy go to Thales before implementation (design decision).

## Domínio connector (DOM)

Add-on data from Domínio (Thomson Reuters), the office's accounting system
([ADR 014](adr/014-dominio-local-connector.md)): a local connector installed at the office reads the
on-premise database over ODBC with the read-only external user and pushes chart of accounts, entries
(razão) and balancete per client company to our API. The data source is chosen per end client
(uploads, Conta Azul or Domínio); all feed the same PNL and REL marts. Domínio Web offices use the
same connector on the downloaded backup (.dom), batch and usually monthly, or upload Domínio report
exports in their fixed layout when they do not want to install anything. RPA was rejected. Priority S: after launch, and
after the PNL track is in production. Shipping (DOM-06.3) is blocked by the Thomson Reuters
confirmation (Q-09), design and build are not.

### DOM-01 - Discovery and contract (8 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-01.1 | Thomson Reuters confirmation: partner registration (Integração com ERP), commercial use of the external user, visible tables (manual, Thales) | RF-26 | S | 2 h | Q-09 |
| DOM-01.2 | Schema discovery on a test Domínio installation with fictional data: companies, chart of accounts, entries, balances, version table; spike doc | RF-26 | S | 6 h | Q-11 |

### DOM-02 - Connector service (22 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-02.1 | Connector skeleton: Windows service, config file, structured local log, refuses write-capable users | RF-26 | S | 4 h | DEC-08, DEC-09, DOM-01.2 |
| DOM-02.2 | ODBC read (SQL Anywhere 16/17) of companies, chart of accounts, entries and balancete; schema-version check before each run | RF-26 | S | 6 h | DOM-02.1 |
| DOM-02.3 | Incremental sync with local watermark, batching, retries and backoff over outbound HTTPS | RF-26 | S | 4 h | DOM-02.2, DOM-03.2 |
| DOM-02.4 | Local CLI for setup: ODBC DSN, pairing code exchange, token stored with DPAPI, status | RF-26 | S | 3 h | DOM-02.1, DOM-03.1 |
| DOM-02.5 | Domínio Web backup mode: extract `contabil.db` from the .dom file, open it locally over ODBC, push the same data in batch, delete the extract | RF-26 | S | 5 h | DOM-02.2, DOM-02.3 |

### DOM-03 - API (10 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-03.1 | Connector tokens per office: pairing code, hashed storage, revoke and rotate, minimum connector version | RF-26, RNF-02 | S | 3 h | BE-02.2, BE-04.3 |
| DOM-03.2 | Ingestion endpoints under RLS with connector-token auth, payload validation, audit log | RF-26, RF-18 | S | 4 h | DOM-03.1, PNL-01.2 |
| DOM-03.3 | Mapping Domínio companies to clients by CNPJ; data source per client (uploads, Conta Azul, Domínio) | RF-26 | S | 3 h | DOM-03.2, BE-02.2 |

### DOM-04 - Data (13 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-04.1 | dbt staging models from Domínio ledger and balancete into the existing intermediate models, so both sources feed the PNL and REL marts | RF-26, RF-24 | S | 5 h | DOM-01.2, PNL-01.3, REL-01.2, REL-01.3 |
| DOM-04.2 | Chart of accounts to dashboard categories and DRE lines *(validation)* | RF-26, RF-24 | S | 3 h | DOM-04.1, REL-01.1 |
| DOM-04.3 | Parser for Domínio report exports (balancete, DRE, razão; XLSX/CSV, fixed layout, no column mapping) in the upload flow, feeding the same marts | RF-26 | S | 5 h | Q-12, DOM-04.1, PNL-02.2 |

### DOM-05 - Release and operations (9 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-05.1 | Signed build, MSI installer and signed auto-update in CI | RF-26, RNF-08 | S | 6 h | DOM-02.1, DEC-08 |
| DOM-05.2 | Monitoring: connector heartbeat, sync and schema-version failure alerts, last-sync date per client | RF-26, RNF-09 | S | 3 h | DOM-03.2, PNL-02.4 |

### DOM-06 - Business (8 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| DOM-06.1 | Office docs and runbook: install, external user setup, pairing, troubleshooting | RF-26 | S | 2 h | DOM-02.4, DOM-05.1, DEC-10 |
| DOM-06.2 | Data processing terms cover the connector and the Domínio data | RF-19 | S | 1 h | PNL-04.2 |
| DOM-06.3 | Beta with one office on Domínio | RF-26 | S | 5 h | DOM-01.1, DOM-03.3, DOM-04.2, DOM-05.2, DOM-06.1, DOM-06.2, REL-03.1 |

- **DOM-01.2:** fictional companies only; the spike records the Domínio version, tables and columns
  used. The schema is undocumented and may change with Domínio updates.
- **DOM-02.2:** reads only the tables listed in the spike (data minimisation); a schema mismatch
  stops the run and alerts instead of loading partial data.
- **DOM-03.2:** a new integration contract for the connector, versioned; changes are Thales's
  decision like any API contract.
- **DOM-04.2:** the partner accountant approves the mapping; the approved example becomes a dbt test.
- **DOM-02.5:** the backup stays on the office machine; only the mapped companies are pushed.
- **DOM-04.3:** needs sample exports with fictional data (Q-12); fixture files are fictional only.
- **DOM-01.1:** also asks whether reading the Domínio Web backup is allowed and whether a Domínio
  Web read API exists or is planned.
- **DOM-06.3:** blocked by DOM-01.1 (Q-09): no shipping before Thomson Reuters confirms.

## Business

### NEG-01 - Launch (14 h)

| ID | Task | Req. | Prio. | Est. | Depends on |
|---|---|---|---|---|---|
| NEG-01.1 | Product name and domain (manual, Thales) | — | M | 1 h | Q-01 |
| NEG-01.2 | Pricing model (manual, Thales): base prices decided ([ADR 015](adr/015-pricing.md)); extra band price and annual discount open | RF-17 | M | 2 h | Q-02 |
| NEG-01.3 | Terms of use, privacy policy and disclaimer review (manual) | RF-19 | M | 3 h | NEG-01.1 |
| NEG-01.4 | Beta with 2-3 accounting offices | — | M | 6 h | FE-03.4, BE-03.7, EXT-01.4 |
| NEG-01.5 | Go-live | — | M | 2 h | NEG-01.4, EST-03.4, BE-05.2, all M tasks |
