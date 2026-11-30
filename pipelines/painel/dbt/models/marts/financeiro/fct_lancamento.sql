-- Grain: one row per entry (id_lancamento). dt_resultado follows var regime (RN-01, Q-02).

select
    id_lancamento,
    id_categoria,
    id_conta,
    dt_competencia,
    dt_vencimento,
    dt_pagamento,
    dt_resultado,
    tp_lancamento,
    nm_contraparte,
    vl_lancamento,
    vl_lancamento_sinal,
    fl_aberto,
    fl_vencido,
    nr_dias_atraso
from {{ ref('int_lancamento__enriquecido') }}
