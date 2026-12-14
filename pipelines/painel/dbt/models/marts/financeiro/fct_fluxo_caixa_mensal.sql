-- Grain: one row per month (dt_inicio_mes), category (id_categoria) and account (id_conta)
-- with realised movement. Realised = paid entries by dt_pagamento, the same rule as
-- fct_fluxo_caixa_diario (reconciled by assert_fluxo_caixa_mensal_concilia_diario).
-- Independent of var regime: cash flow is always on a cash basis.

with realizados as (

    select
        cast(date_trunc('month', dt_pagamento) as date)                as dt_inicio_mes,
        id_categoria,
        id_conta,
        tp_lancamento,
        vl_lancamento
    from {{ ref('int_lancamento__enriquecido') }}
    where dt_pagamento is not null

)

select
    md5(cast(dt_inicio_mes as varchar) || '|' || id_categoria || '|' || id_conta)
                                                                       as id_fluxo_caixa_mensal,
    dt_inicio_mes,
    id_categoria,
    id_conta,
    tp_lancamento,
    cast(sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end) as decimal(18, 2))
                                                                       as vl_entrada,
    cast(sum(case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end) as decimal(18, 2))
                                                                       as vl_saida,
    cast(sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else -vl_lancamento end)
        as decimal(18, 2))                                             as vl_movimento,
    cast(count(*) as integer)                                          as nr_lancamentos
from realizados
group by dt_inicio_mes, id_categoria, id_conta, tp_lancamento
