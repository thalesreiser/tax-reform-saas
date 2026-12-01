# clientes/

One JSON file per client. This public repository holds only the demos, with fictional data
(ADR 003 of `painel-clientes`). Real client configurations are never committed.

Each file follows `schemas/cliente.schema.json` (the single source of truth), checked by
`pipeline/config.py` (Pydantic, `load_cliente`).
Authorised e-mails never go here (ADR 003 of `painel-clientes`).

- `demo-bpo.json`: `financeiro` template, CSV source.
