# 03 - Open questions and decisions

Questions (Q) need information; decisions (DEC) need a choice. Each answer that changes the plan
ends in an ADR.

## Open

| ID | Question | Recommendation | Blocks |
|---|---|---|---|
| Q-01 | Product name and domain | — | NEG-01.1, FE-01.2, EXT-01.6 |
| Q-02 | Pricing: price of an extra fair-use band of 50 end clients per add-on, and whether an annual plan has a discount | Base prices decided ([ADR 015](adr/015-pricing.md)): band price as a fraction of the minimum wage, annual discount to be checked with the beta offices | NEG-01.2, NEG-01.4, BE-04.1, PNL-04.1 |
| Q-03 | How many hours per week are available for the project | — | Schedule |
| Q-06 | Partner accountant: availability per week, how golden cases are delivered, compensation | Spreadsheet of cases per regime, one review session per week | MOT-02.7, MOT-03.3 |
| DEC-06 | Public API versioning and deprecation policy ([proposal](api/versioning-policy.md)); reference UI at `/docs` loaded from a CDN | Path major, 12-month window with Deprecation/Sunset headers; Scalar from jsDelivr pinned | BE-03.6, BE-03.7 |
| DEC-08 | Domínio connector stack and distribution; code-signing certificate (about USD 200-500/year) | Single Windows service binary in .NET 8 or Go, signed MSI with auto-update ([ADR 014](adr/014-dominio-local-connector.md)) | DOM-02.1, DOM-05.1 |
| DEC-09 | Does the Domínio connector live in this public repository or in a separate one | — | DOM-02.1 |
| DEC-10 | Support model for offices using the Domínio connector: who installs, who answers failures, response times | — | DOM-06.1, DOM-06.3 |
| Q-09 | Thomson Reuters (partner registration, Integração com ERP): is commercial use of the Domínio external user by a third party allowed, which tables does it see, is reading the Domínio Web backup for this purpose allowed, and does a Domínio Web read API exist or is one planned | Ask before schema discovery ends; blocks shipping, not design | DOM-01.1, DOM-06.3 |
| Q-12 | Sample Domínio report exports (balancete, DRE, razão) with fictional data, for the fixed-layout parser | — | DOM-04.3 |
| Q-11 | Access to a test Domínio installation with fictional data for schema discovery | — | DOM-01.2 |
| DEC-11 | How much client data `GET /v1/me` returns to an API key holder | Display name (trade name, else legal name) and CNPJ masked to its first and last two characters; no office, ids, fiscal profile or full CNPJ | BE-03.9, EXT-01.2 |

## Answered

| ID | Answer | Date | ADR |
|---|---|---|---|
| — | Stack approved (TypeScript monorepo, official engines as sidecars) | 2026-11-23 | [001](adr/001-stack.md) |
| — | Plugin = public API + SDK and browser extension | 2026-11-23 | [001](adr/001-stack.md) |
| — | Simulator = current vs reform, 2026-2033 | 2026-11-23 | — |
| — | Customer = accounting offices | 2026-11-23 | — |
| — | Thales has a partner accountant to validate rules | 2026-11-23 | — |
| Q-07 | The extension's first target is the Emissor Nacional da NFS-e; the form mapping and its risks become an ADR in EXT-01.1 | 2026-11-23 | — |
| DEC-02 | Public repository with a proprietary licence | 2026-11-23 | [002](adr/002-public-repository.md) |
| DEC-03 | Visual direction "G - Aurora" (lavender-to-mint gradient, glass cards, violet primary, Outfit), with AA contrast adjustments; dark mode proposal pending approval | 2026-11-23 | [006](adr/006-visual-direction-aurora.md) |
| DEC-05 | Financial dashboard as a module: daily CI job, code in the monorepo, add-on billing per end client (billing replaced by ADR 013) | 2026-11-30 | [010](adr/010-dashboard-module.md) |
| DEC-01 | Fly.io (API and engines) and Supabase (Postgres) in São Paulo; Cloud Run and Oracle were blocked because their Brazilian billing requires a CNPJ | 2026-11-23 | [008](adr/008-hosting-fly-io-supabase.md) |
| Q-04 | The comparison includes IRPJ, CSLL and CPP, for Simples Nacional, Lucro Presumido and Lucro Real | 2026-12-04 | [012](adr/012-wider-comparison-scope.md) |
| Q-05 | ICMS-ST, DIFAL and state benefits are in the MVP, starting with RS and SP; other UFs after launch | 2026-12-04 | [012](adr/012-wider-comparison-scope.md) |
| Q-08 | API keys are per client company, created by the office | 2026-12-04 | — |
| DEC-04 | Copy-paste helper first, then assisted fill of steps 2-3 without submit; official API only for XSD validation | 2026-12-04 | [009](adr/009-nfse-extension-approach.md) |
| DEC-07 | Core system (tax calculator) plus two paid add-ons, Painel por cliente and Relatórios financeiros, billed per office with a flat price each | 2026-12-04 | [013](adr/013-core-and-add-on-modules.md) |
| RN-01 (Q-02 of `painel-clientes`) | Cash or accrual basis: the dashboard keeps the cash basis (`regime = caixa`); the Relatórios financeiros module shows the DRE by competência and the realised cash flow side by side | 2026-12-04 | [013](adr/013-core-and-add-on-modules.md) |
| — | Add-on data from both Conta Azul and Domínio (local connector), chosen per end client | 2026-12-04 | [014](adr/014-dominio-local-connector.md) |
| Q-10 | Domínio Web offices: the connector reads the downloaded backup (.dom) locally, plus import of Domínio report exports as a no-install fallback; RPA rejected | 2026-12-04 | [014](adr/014-dominio-local-connector.md) |
| Q-02 (base prices) | Monthly, per office, as fractions of the minimum wage in force: core 100%, Painel por cliente 30%, Relatórios financeiros 25%, both add-ons 45%; fair-use limit of ADR 013 unchanged | 2026-12-04 | [015](adr/015-pricing.md) |
