# Runbook: enable or disable an add-on module for an office

Turns the paid add-on modules of [ADR 013](../adr/013-core-and-add-on-modules.md) on and off for
one office (BE-04.3, RF-25): `painel` (Painel por cliente) and `relatorios` (Relatórios
financeiros). Until PNL-04.1 links the flags to the subscription, this is the only way to change
them: the API reads `office_modules` but has no route that writes it, and the application role
(`trs_app`) has `SELECT` only.

## Who

- **Runs it:** Thales. It needs the migration (owner) connection string of the environment, the
  same one used to apply migrations.
- **Approves it:** Thales (the office has contracted the add-on, or is in the beta).

## Before you start

- The office id (UUID), e.g. from `select id, name from offices order by name`.
- `psql` (or the Supabase SQL editor) connected with the migration role of the target environment.
  Row-level security is forced on the table; the migration role bypasses it, `trs_app` does not.

## Enable

```sql
insert into office_modules (office_id, module, note)
values ('<office-id>', 'painel', 'enabled manually: <reason, no fiscal data>')
on conflict (office_id, module) do nothing;
```

Use `'relatorios'` for the reports module. The change applies to the next request; the web reads
it from `GET /office` when the session loads.

## Disable

```sql
delete from office_modules where office_id = '<office-id>' and module = 'painel';
```

Disabling hides the dashboard in the web and makes its routes answer 403 `MODULE_NOT_ENABLED`.
No data is deleted: mappings, uploads and loaded marts stay, and the module shows them again when
it is re-enabled.

## Check

```sql
-- Modules per office and end clients with a dashboard data source (provisional limit: 100).
select o.id, o.name, array_agg(m.module order by m.module) filter (where m.module is not null) as modules,
  (select count(*) from dashboard_client_mappings c where c.office_id = o.id) as active_clients
from offices o left join office_modules m on m.office_id = o.id
group by o.id, o.name order by o.name;
```

The limit is only reported (`GET /office` returns `moduleUsage`); nothing is blocked above it.
Billing per band of clients is PNL-04.1.

## When this ships

Migration `0022_office_modules.sql` enables `painel` for every office that already used the
dashboard (a column mapping, an upload, a refresh run or a Conta Azul connection), so none of them
loses access. Every other office starts with no add-on and needs the "Enable" step above.
