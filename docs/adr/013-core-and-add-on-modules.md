# 013 - Core system and paid add-on modules

- **Status:** accepted
- **Date:** 2026-12-04
- **Decided by:** Thales Reiser
- **Reference:** Q-02 (pricing), RN-01 / Q-02 of `painel-clientes` (cash or accrual basis), PNL-04.1,
  [ADR 010](010-dashboard-module.md)

## Context

[ADR 010](010-dashboard-module.md) made the financial dashboard a module of this product, sold as an
add-on billed per end client with an active dashboard. Two things were still open:

- How the product is packaged as a whole now that it holds more than the tax calculator.
- Which basis the financial numbers use. RN-01 of `painel-clientes` (its Q-02) asked whether the
  result is shown on a cash basis (regime de caixa) or an accrual basis (competência). The dashboard
  marts already support both through the dbt var `regime`, and the default is `caixa`: the monthly
  result (`fct_resultado_mensal`) uses the payment date, and the cash-flow mart
  (`fct_fluxo_caixa_diario`) is realised cash by definition.

Accountants report the P&L (DRE) by competência, while business owners follow realised cash. Showing
only one of them leaves either the accountant or the owner without the view they use.

## Options considered

Packaging and billing:

1. **Core plus add-ons billed per end client** (ADR 010 as written): price follows usage, but the
   office has to manage which clients have the add-on and the bill changes every month.
2. **Core plus add-ons billed per office, flat price per add-on:** simple to sell and to bill; the
   office enables a module once for all its clients. Revenue does not grow with the number of clients
   using the module (the core plan tiers in Q-02 already grow with clients).
3. **Everything included in every plan:** simplest, but no way to charge for the financial modules
   and the core price has to carry their cost.

Cash and accrual basis:

1. **A cash/accrual toggle inside the dashboard:** one module, but the same chart means different
   things depending on a setting, and the accountant's DRE layout does not fit the dashboard pages.
2. **A separate reports module with the DRE by competência and the realised cash flow side by side,**
   built from the same data sources as the dashboard (uploaded CSV/XLSX files with column mapping
   and the Conta Azul integration, [ADR 011](011-conta-azul-token-storage.md)); the dashboard keeps
   its current basis.
3. **Accrual only:** matches the accountant, but the owner loses the cash view.

## Decision

Thales chose, on 2026-12-04:

- The product is sold as a **core system, the tax calculator** (simulator, public API and SDK,
  browser extension), plus **two paid add-on modules**:
  - **Painel por cliente:** the financial dashboard of [ADR 010](010-dashboard-module.md).
  - **Relatórios financeiros:** a separate module with the DRE by competência and the realised cash
    flow (regime de caixa) side by side, from the same data sources as the dashboard.
- **Add-ons are billed per office:** one flat price per add-on for the whole office, not per end
  client. This replaces the per-end-client billing of ADR 010. Prices stay open under Q-02.
- **Fair-use client limit per add-on (Thales, 2026-12-04):** each add-on's flat price covers the
  office's end clients up to a limit; above it the office moves to the next band (an extra fixed
  amount per band of clients). The limit is a pricing lever, not a cost guard: the marginal
  infrastructure cost of one more end client is small. **Provisional value: 100 end clients with
  the add-on active per office, bands of 50 above it**, to be revisited with the beta offices
  (NEG-01.4) before prices are published. Enforced by BE-04.3 (count) and PNL-04.1 (billing).
- The dashboard keeps its current basis, **cash (`regime = caixa`)**. Both bases are offered in the
  reports module. Option 1 (a toggle in the dashboard) and per-end-client billing were rejected.

## Consequences

- New requirements RF-24 (reports module) and RF-25 (per-office module entitlement); RF-17 now
  covers the add-ons billed per office.
- New task BE-04.3: per-office module flags that gate the dashboard and reports routes and UI. The
  flag can be set manually before billing exists; BE-04.1 later turns it on and off from the
  subscription (PNL-04.1).
- PNL-04.1 becomes per-office add-on billing for both modules.
- New track REL (Relatórios financeiros), priority S, after launch. Its dbt marts reuse the staging
  and intermediate models of `pipelines/painel/`, and the DRE layout is validated with the partner
  accountant before it ships.
- RN-01 / Q-02 of `painel-clientes` is closed: cash in the dashboard, both bases in the reports module.
