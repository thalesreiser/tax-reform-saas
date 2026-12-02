-- Grain: one row (the balance date), only when raw_saldo has balances (INT-01.4).

select
    max(cast(dt_saldo as date))                                        as dt_saldo,
    cast(sum(vl_saldo) as decimal(18, 2))                              as vl_saldo,
    cast(count(*) as integer)                                          as nr_contas
from {{ source('financeiro', 'raw_saldo') }}
having count(*) > 0
