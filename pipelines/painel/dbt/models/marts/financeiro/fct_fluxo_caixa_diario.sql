-- Grain: one row per day with movement (dt_data).
-- Realised: paid entries by dt_pagamento. Forecast: open entries by dt_vencimento
-- (overdue open entries stay on their past due date).

with movimentos as (

    select
        dt_pagamento                                                   as dt_data,
        case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end as vl_entrada_realizada,
        case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end as vl_saida_realizada,
        0                                                              as vl_entrada_prevista,
        0                                                              as vl_saida_prevista
    from {{ ref('int_lancamento__enriquecido') }}
    where dt_pagamento is not null

    union all

    select
        dt_vencimento,
        0,
        0,
        case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end,
        case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end
    from {{ ref('int_lancamento__enriquecido') }}
    where dt_pagamento is null

)

select
    dt_data,
    cast(sum(vl_entrada_realizada) as decimal(18, 2))                  as vl_entrada_realizada,
    cast(sum(vl_saida_realizada) as decimal(18, 2))                    as vl_saida_realizada,
    cast(sum(vl_entrada_realizada - vl_saida_realizada) as decimal(18, 2))
                                                                       as vl_saldo_realizado,
    cast(sum(vl_entrada_prevista) as decimal(18, 2))                   as vl_entrada_prevista,
    cast(sum(vl_saida_prevista) as decimal(18, 2))                     as vl_saida_prevista,
    cast(sum(vl_entrada_prevista - vl_saida_prevista) as decimal(18, 2))
                                                                       as vl_saldo_previsto
from movimentos
group by dt_data
