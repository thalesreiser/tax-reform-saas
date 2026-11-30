-- Realised daily cash flow reconciles with the paid entries in fct_lancamento, per day.
{{ config(tags=['financeiro']) }}

with esperado as (

    select
        dt_pagamento as dt_data,
        sum(case when tp_lancamento = 'RECEITA' then vl_lancamento else 0 end) as vl_entrada,
        sum(case when tp_lancamento = 'DESPESA' then vl_lancamento else 0 end) as vl_saida
    from {{ ref('fct_lancamento') }}
    where dt_pagamento is not null
    group by dt_pagamento

)

select
    coalesce(f.dt_data, e.dt_data) as dt_data,
    f.vl_entrada_realizada,
    f.vl_saida_realizada,
    e.vl_entrada,
    e.vl_saida
from {{ ref('fct_fluxo_caixa_diario') }} as f
full outer join esperado as e
    on e.dt_data = f.dt_data
where coalesce(f.vl_entrada_realizada, 0) <> coalesce(e.vl_entrada, 0)
    or coalesce(f.vl_saida_realizada, 0) <> coalesce(e.vl_saida, 0)
    or f.vl_saldo_realizado <> f.vl_entrada_realizada - f.vl_saida_realizada
