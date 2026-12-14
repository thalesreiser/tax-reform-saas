-- Per month: inflows minus outflows equals the movement on every row, and the monthly
-- totals by category and account add up to the realised daily cash flow.
{{ config(tags=['financeiro']) }}

with mensal as (

    select
        dt_inicio_mes,
        sum(vl_entrada)   as vl_entrada,
        sum(vl_saida)     as vl_saida,
        sum(vl_movimento) as vl_movimento
    from {{ ref('fct_fluxo_caixa_mensal') }}
    group by dt_inicio_mes

),

diario as (

    select
        d.dt_inicio_mes,
        sum(f.vl_entrada_realizada) as vl_entrada,
        sum(f.vl_saida_realizada)   as vl_saida,
        sum(f.vl_saldo_realizado)   as vl_movimento
    from {{ ref('fct_fluxo_caixa_diario') }} as f
    inner join {{ ref('dim_data') }} as d
        on d.dt_data = f.dt_data
    group by d.dt_inicio_mes
    having sum(f.vl_entrada_realizada) <> 0 or sum(f.vl_saida_realizada) <> 0

),

divergencias_mes as (

    select coalesce(m.dt_inicio_mes, d.dt_inicio_mes) as dt_inicio_mes
    from mensal as m
    full outer join diario as d
        on d.dt_inicio_mes = m.dt_inicio_mes
    where coalesce(m.vl_entrada, 0) <> coalesce(d.vl_entrada, 0)
        or coalesce(m.vl_saida, 0) <> coalesce(d.vl_saida, 0)
        or coalesce(m.vl_movimento, 0) <> coalesce(d.vl_movimento, 0)

),

divergencias_linha as (

    select dt_inicio_mes
    from {{ ref('fct_fluxo_caixa_mensal') }}
    where vl_movimento <> vl_entrada - vl_saida
        or (tp_lancamento = 'RECEITA' and vl_saida <> 0)
        or (tp_lancamento = 'DESPESA' and vl_entrada <> 0)

)

select dt_inicio_mes from divergencias_mes
union all
select dt_inicio_mes from divergencias_linha
