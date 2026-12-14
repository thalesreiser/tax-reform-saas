# 015 - Pricing as fractions of the minimum wage

- **Status:** accepted
- **Date:** 2026-12-04
- **Decided by:** Thales Reiser
- **Reference:** Q-02, NEG-01.2, BE-04.1, PNL-04.1, FE-04.1,
  [ADR 013](013-core-and-add-on-modules.md)

## Context

[ADR 013](013-core-and-add-on-modules.md) split the product into a core system (the tax calculator)
and two add-on modules billed per office with a flat price each (Painel por cliente and Relatórios
financeiros), with a provisional fair-use limit per add-on. The prices themselves were left open
under Q-02.

The customers are accounting offices, which already think about their own fees in multiples of the
Brazilian minimum wage (salário mínimo). A price list fixed in reais has to be revised by hand every
year to keep up with inflation, and each revision is a price-change conversation with every office.

## Options considered

1. **Fixed prices in BRL:** easiest to read and to configure in the billing provider; loses value
   every year and every update is a manual price change announced to customers.
2. **Price per end client (per client company):** follows usage closely, but the bill changes every
   month and [ADR 013](013-core-and-add-on-modules.md) already chose a flat price per office for the
   add-ons.
3. **Prices as fractions of the minimum wage in force:** prices follow the yearly minimum-wage
   update with no renegotiation, and the unit is familiar to accountants; the BRL value changes once
   a year and has to be recomputed when a new minimum wage is published.

## Decision

Thales chose option 3 on 2026-12-04. All prices are monthly, per office, and expressed as a fraction
of the **national minimum wage in force** at the billing date:

| Item | Price per month per office |
|---|---|
| Core system (tax calculator) | 1 minimum wage (100%) |
| Painel por cliente add-on | 30% of the minimum wage |
| Relatórios financeiros add-on | 25% of the minimum wage |
| Both add-ons (bundle) | 45% of the minimum wage |

- The BRL amount is always computed from the minimum wage in force; no BRL value is fixed in the
  price list or in code. *Example only:* with a minimum wage of R$ 1,621.00 (2026), the core
  would be R$ 1,621.00, Painel R$ 486.30, Relatórios R$ 405.25 and the bundle R$ 729.45.
- The fair-use limit of [ADR 013](013-core-and-add-on-modules.md) stays provisional: 100 end clients
  with the add-on active per office, bands of 50 above it. The **price of an extra band is still
  open**.
- Still open: the price of an extra band and whether an annual plan has a discount (Q-02).
  Per-end-client pricing and fixed BRL prices were rejected.

## Consequences

- BE-04.1 and PNL-04.1 store prices as a percentage of the minimum wage plus the minimum-wage value
  per validity date (a small versioned table), and compute the BRL amount when a charge is created.
  The new minimum wage takes effect on the first billing cycle after it is in force.
- FE-04.1 (landing page and pricing) shows the BRL amount computed from the current minimum wage,
  optionally with the fraction.
- Q-02 is answered for the base prices; the band price and the annual-plan discount stay open.
