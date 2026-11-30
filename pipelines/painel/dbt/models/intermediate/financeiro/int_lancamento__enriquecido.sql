-- Grain: one row per entry. Adds keys, status flags and the RN-01 result date.
-- dt_resultado follows var regime (Q-02): caixa = dt_pagamento (open entries have none),
-- competencia = dt_competencia, falling back to dt_vencimento when not mapped.

select
    id_lancamento,
    md5(tp_lancamento || '|' || nm_categoria)                          as id_categoria,
    md5(nm_conta)                                                      as id_conta,
    dt_competencia,
    dt_vencimento,
    dt_pagamento,
    {% if regime() == 'competencia' -%}
    coalesce(dt_competencia, dt_vencimento)
    {%- else -%}
    dt_pagamento
    {%- endif %}                                                       as dt_resultado,
    vl_lancamento,
    case when tp_lancamento = 'RECEITA' then vl_lancamento else -vl_lancamento end
                                                                       as vl_lancamento_sinal,
    tp_lancamento,
    nm_categoria,
    nm_conta,
    nm_contraparte,
    dt_pagamento is null                                               as fl_aberto,
    dt_pagamento is null and dt_vencimento < {{ dt_referencia() }}     as fl_vencido,
    case
        when dt_pagamento is null and dt_vencimento < {{ dt_referencia() }}
            then cast({{ dbt.datediff('dt_vencimento', dt_referencia(), 'day') }} as integer)
        else 0
    end                                                                as nr_dias_atraso
from {{ ref('stg_financeiro__lancamentos') }}
