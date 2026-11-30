-- RN-01: per month, result = revenue - expenses, and it matches the entries in fct_lancamento.
{{ config(tags=['financeiro']) }}

with esperado as (

    select
        d.dt_inicio_mes,
        sum(case when f.tp_lancamento = 'RECEITA' then f.vl_lancamento else 0 end)
            - sum(case when f.tp_lancamento = 'DESPESA' then f.vl_lancamento else 0 end)
            as vl_esperado
    from {{ ref('fct_lancamento') }} as f
    inner join {{ ref('dim_data') }} as d
        on d.dt_data = f.dt_resultado
    group by d.dt_inicio_mes

)

select
    coalesce(r.dt_inicio_mes, e.dt_inicio_mes) as dt_inicio_mes,
    r.vl_receita,
    r.vl_despesa,
    r.vl_resultado,
    e.vl_esperado
from {{ ref('fct_resultado_mensal') }} as r
full outer join esperado as e
    on e.dt_inicio_mes = r.dt_inicio_mes
where r.vl_resultado is null
    or e.vl_esperado is null
    or r.vl_resultado <> r.vl_receita - r.vl_despesa
    or r.vl_resultado <> e.vl_esperado
