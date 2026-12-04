# 014 - Domínio data through a local connector

- **Status:** accepted
- **Date:** 2026-12-04
- **Decided by:** Thales Reiser
- **Reference:** DEC-08, DEC-09, DEC-10, Q-09, Q-10, Q-11, Q-12; DOM track;
  [ADR 010](010-dashboard-module.md), [ADR 011](011-conta-azul-token-storage.md),
  [ADR 013](013-core-and-add-on-modules.md)

## Context

The add-on modules of [ADR 013](013-core-and-add-on-modules.md) (Painel por cliente and Relatórios
financeiros) read an end client's data from uploaded files or from Conta Azul, the end client's ERP
([ADR 011](011-conta-azul-token-storage.md)). Many accounting offices keep the books of their clients
in Domínio (Thomson Reuters), and not every end client uses Conta Azul. Reading the office's own
accounting data would cover those clients with no work on the client side.

Research findings:

- **There is no public Domínio read API.** The Onvio BR Accounting API and the "Integração com ERP"
  are write-only: an ERP sends entries into Domínio, nothing is read back
  ([solution 8476](https://suporte.dominioatendimento.com/central/faces/solucao.html?codigo=8476)).
- **Domínio documents a read-only "Usuário Externo"** for reading its database over ODBC (SQL
  Anywhere 16/17 driver) ([solution 3227](https://suporte.dominioatendimento.com/central/faces/solucao.html?codigo=3227)).
  It works only for on-premise installations, not for Domínio Web.
- **Domínio Web offices can download a full backup (.dom)** from Domínio Atendimento/Onvio; it
  contains `contabil.db`, which opens locally with the same SQL Anywhere ODBC driver. HubCount
  documents this route ([HubCount - Domínio Web](https://ajuda.hubcount.com.br/pt-BR/articles/14744006-dominio-web)).
- **The same pattern is used in the market:** HubCount reads Domínio through a local integrator
  installed at the office
  ([HubCount - Domínio](https://www.hubcount.com.br/integracao-hubcount-business-intelligence/dominio)).
- **The database schema is undocumented** and may change with Domínio updates.
- **Unconfirmed:** whether the EULA allows commercial third-party access through the external user,
  and which tables that user sees.

## Options considered

1. **Replace Conta Azul with Domínio:** one source to maintain, but drops clients already on Conta
   Azul and offices that do not use Domínio. Rejected.
2. **Import of Domínio report exports (balancete, DRE, razão) uploaded by the accountant:** no
   software at the office, but manual every month and no daily refresh. Rejected as the only path;
   accepted as a fallback (see Decision).
3. **Uploading the Domínio Web backup (.dom) to our servers:** the full database of every client
   leaves the office. Rejected; the backup is read locally by the connector instead (see Decision).
5. **Robotic screen automation (RPA) on Domínio Web:** brittle, needs office credentials, likely
   against the terms of use. Rejected.
4. **Local connector reading the on-premise database through the external user and pushing to our
   API:** automatic and daily, reads only what is needed; needs a program installed at the office,
   a signed release pipeline and tracking of schema changes.

## Decision

Thales chose, on 2026-12-04:

- The add-on modules get data from **both sources, chosen per end client**: **Conta Azul** (kept as
  built) or **Domínio through a local connector** (option 4).
- The connector is a small program installed on the office's server or PC. It reads the Domínio
  database over ODBC with the read-only external user and pushes, per client company, the chart of
  accounts, journal entries (razão) and balancete to our API.
- **Domínio Web offices are supported by two combined routes** (closes Q-10):
  1. The **same local connector reads the full Domínio backup (.dom)** downloaded by the office: it
     extracts `contabil.db` locally, opens it with the SQL Anywhere ODBC driver and pushes the same
     data. Batch, typically monthly after closing. The backup never leaves the office machine and is
     deleted after the run.
  2. **Import of reports exported from Domínio** (balancete, DRE, razão as XLSX/CSV in Domínio's fixed
     layout, no column mapping) through the existing upload flow, as a fallback for offices that do
     not want to install anything.
- Both sources feed the **same dbt marts** of the PNL and REL tracks, so dashboards and reports do
  not depend on the source.

### Security design (recommendations, binding for the DOM track)

- **Per-office connector token**, never a user password: issued in the web app through a short-lived
  pairing code, stored hashed on our side, scoped to ingestion for that office only, revocable and
  rotatable. On the office machine it is stored with Windows DPAPI (machine scope).
- **Outbound HTTPS only** (TLS 1.2+) to our API; the connector opens no inbound port and needs no
  firewall change.
- **Read-only external user**, never `dba` or any write-capable user; the connector refuses to run if
  the configured user can write.
- **Data minimisation:** only the accounting tables needed (companies, chart of accounts, entries,
  balances), only for companies linked to a client, only the configured period; no payroll, no
  personal data of employees, no documents.
- **Signed, auto-updating releases:** code-signed binary and installer; updates are downloaded over
  HTTPS and their signature is checked before install; the API can refuse versions below a minimum.
- **Company mapping by CNPJ:** each Domínio company is matched to one of the office's clients by CNPJ;
  unmatched companies are not sent until the accountant links them.
- **Schema-version detection:** the connector records the Domínio version and checks the expected
  tables and columns before each run; a mismatch stops the sync and alerts the office and us,
  instead of loading wrong numbers.
- **Ingestion under RLS:** pushed data lands in the office's rows, under the same row-level security
  as uploads and Conta Azul; every sync is written to the audit log.
- **LGPD:** the data is accounting data of the office's end clients. The office is the controller and
  we are the operator; the data processing terms cover the connector, and export and deletion
  (RF-19) cover the pushed data.

### Open decisions for Thales (not decided here)

- **DEC-08 - Connector stack and distribution.** Recommendation: a single Windows service binary in
  .NET 8 (first-class ODBC and Windows service support, DPAPI built in) or Go (small static binary),
  shipped as a signed MSI. A code-signing certificate costs roughly USD 200-500 per year (OV/EV), a
  new recurring cost.
- **DEC-09 - Whether the connector lives in this public repository** (ADR 002) or in a separate one.
- **DEC-10 - Support model for offices:** who installs, who answers when a sync fails, response times.

### Pre-build confirmation

**Q-09:** confirm with Thomson Reuters, through partner registration on dominiosistemas.com.br
("Integração com ERP"), that commercial use of the external user by a third party is allowed and which
tables it sees; whether reading the Domínio Web backup for this purpose is allowed; and whether a
read API for Domínio Web exists or is planned. This **blocks shipping** the connector (beta, DOM-06.3), not its design.

## Consequences

- New track **DOM - Conector Domínio** in the development plan (18 tasks, 70 h, priority S, after
  launch), and requirement RF-26; RF-24 and RF-25 now read from either source.
- Each client records its data source (uploads, Conta Azul or Domínio).
- New dbt staging models map the Domínio ledger and balancete into the existing intermediate models;
  the chart of accounts is mapped to the dashboard categories and DRE lines with the partner
  accountant *(validation)*.
- New API routes for connector ingestion and token pairing; they are a new integration contract for
  the connector, versioned like `/v1`.
- Open items DEC-08, DEC-09, DEC-10, Q-09, Q-11 and Q-12 added to `docs/03-open-questions.md`;
  Q-10 (Domínio Web) is answered by this ADR.
- A parser for Domínio's fixed report layout needs a sample export with fictional data (Q-12).
