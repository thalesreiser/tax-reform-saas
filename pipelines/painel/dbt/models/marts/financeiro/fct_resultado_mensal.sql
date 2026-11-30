-- Grain: one row per month with a result date (dt_inicio_mes). RN-01: result = revenue -
-- expenses, by dt_resultado (var regime, Q-02). Entries without dt_resultado are left out.

select
    d.dt_inicio_mes,
    cast(sum(case when l.tp_lancamento = 'RECEITA' then l.vl_lancamento else 0 end)
        as decimal(18, 2))                                             as vl_receita,
    cast(sum(case when l.tp_lancamento = 'DESPESA' then l.vl_lancamento else 0 end)
        as decimal(18, 2))                                             as vl_despesa,
    cast(sum(l.vl_lancamento_sinal) as decimal(18, 2))                 as vl_resultado
from {{ ref('int_lancamento__enriquecido') }} as l
inner join {{ ref('dim_data') }} as d
    on d.dt_data = l.dt_resultado
group by d.dt_inicio_mes
