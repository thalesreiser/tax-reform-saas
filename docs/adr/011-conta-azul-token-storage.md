# 011 - Storage of Conta Azul OAuth tokens

- **Status:** accepted
- **Date:** 2026-11-30
- **Decided by:** Thales Reiser
- **Reference:** Q-C of the `painel-clientes` spike INT-01.1; PNL-02.3; [ADR 010](010-dashboard-module.md)

## Context

The financial dashboard ([ADR 010](010-dashboard-module.md)) can read an office's data from the
Conta Azul API instead of uploaded files. The spike
[`docs/spikes/INT-01.1-conta-azul-api.md`](https://github.com/thalesreiser/painel-clientes/blob/develop/docs/spikes/INT-01.1-conta-azul-api.md)
in `painel-clientes` found that the OAuth scope is fixed and grants administrator access to the
office's Conta Azul account, so a leaked token gives write access to its books. Refresh tokens may
rotate on use, so the daily job must be able to write the new token back. Each office authorises
once, and offices are added without a repository change.

## Options considered

1. **GitHub Actions secrets per office:** simple, but the job cannot write rotated tokens back
   without a privileged token, and each new office needs a repository change.
2. **Encrypted column in the product's Postgres, per office, under row-level security:** supports
   rotation and self-service authorisation; more code.
3. **External secret manager:** best isolation; a new provider and possible cost.

## Decision

Option 2, chosen by Thales on 2026-11-30.

- Each office's Conta Azul access and refresh tokens are stored in an encrypted column of a table
  keyed by office in the tax-reform-saas Postgres, protected by row-level security.
- The encryption key lives in the platform secrets, as a single secret. Tokens are never stored as
  GitHub secrets per office.
- The daily job reads and decrypts the tokens at run time, refreshes them and writes a rotated
  refresh token back in the same way.

## Consequences

- The Conta Azul authorisation callback (one time per office) and the token table are built in this
  repository; part of `painel-clientes` INT-01.3 moves here with PNL-02.3.
- Tokens and the key are never logged or committed; gitleaks still applies.
- A revoked token (401) fails only that office and is reported for re-authorisation.
- Key rotation means re-encrypting the column; it is not automated in the pilot.
