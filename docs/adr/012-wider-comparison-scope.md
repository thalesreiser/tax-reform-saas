# 012 - Wider comparison scope: income and payroll taxes, ICMS-ST, DIFAL and state benefits

- **Status:** accepted
- **Date:** 2026-12-04
- **Decided by:** Thales
- **Reference:** Q-04, Q-05, RF-22, RF-23, MOT-02.2, MOT-02.4, MOT-02.8 to MOT-02.14, MOT-03.2

## Context

The reform replaces consumption taxes only (PIS, Cofins, IPI, ICMS, ISS → CBS, IBS, IS). The plan
recommended comparing only those in the MVP (Q-04) and leaving ICMS-ST, DIFAL and state benefits
out with a notice (Q-05), to keep the current-tax engine small and the accountant's validation
short.

An accountant choosing between Simples Nacional, Lucro Presumido and Lucro Real decides on the
total burden, not on consumption taxes alone. And for companies that sell goods, ST, DIFAL and
state benefits often move the ICMS figure more than the base rate does, so leaving them out would
make the "before" side of the comparison wrong for exactly the clients that need it most.

## Options considered

1. **Consumption taxes only, ST/DIFAL/benefits out with a notice:** smallest scope; the result
   misses the regime decision and is wrong for ST and benefit cases.
2. **Total burden (IRPJ, CSLL, CPP) and ST/DIFAL/benefits for every UF:** complete, but 27 sets of
   state rules do not fit the MVP.
3. **Total burden, and ST/DIFAL/benefits for RS and SP first, other UFs after launch:** useful
   regime comparison and correct ICMS for the first two states, with a bounded cost.

## Decision

Option 3, chosen by Thales on 2026-12-04:

- The comparison includes IRPJ, CSLL and CPP for Simples Nacional (shares of the DAS), Lucro
  Presumido and Lucro Real. Lucro Real is in the MVP.
- ICMS-ST, DIFAL and the main state benefits are in the MVP for **RS and SP**. Other UFs come after
  launch, one card per UF, in the order the beta offices need them. Profiles in uncovered UFs get a
  notice, as before.
- IRPJ, CSLL and CPP are not changed by the reform; the simulator shows them as the same amounts
  every year so the total is comparable, and keeps consumption, income and payroll taxes visible
  separately.
- Lucro Real works from an informed accounting profit with additions and exclusions; we do not keep
  LALUR bookkeeping.

## Consequences

- New tasks MOT-02.8 (IRPJ/CSLL Presumido, 5 h), MOT-02.9 (IRPJ/CSLL Real, 6 h), MOT-02.10 (CPP,
  4 h), MOT-02.11 (ST RS/SP, 8 h), MOT-02.12 (DIFAL RS/SP, 4 h), MOT-02.13 (benefits RS/SP, 6 h),
  MOT-02.14 (next UF, S, 4 h each) and BE-02.3b (profile fields, 3 h). MOT-02.2, MOT-02.7,
  MOT-03.2, MOT-03.3 and FE-02.3 grow. M scope: 338 h → 385 h, about two more weeks at 25 h/week.
- The fiscal profile gains payroll, profit or activity, ST products and declared benefits.
- ST lists, MVAs and benefit rules are versioned rule tables with the legal source of each row
  (ADR 003), so a past simulation stays reproducible.
- The partner accountant validates more golden cases (Q-06 still open): income and payroll taxes
  for the three regimes, and ST, DIFAL and benefit cases for RS and SP.
