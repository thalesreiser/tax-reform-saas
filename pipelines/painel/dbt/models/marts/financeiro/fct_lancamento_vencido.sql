-- Grain: one row per open entry due before the reference date (var dt_referencia).
-- tp_lancamento RECEITA = overdue receivable, DESPESA = overdue payable.

select
    id_lancamento,
    id_categoria,
    id_conta,
    tp_lancamento,
    dt_vencimento,
    nm_contraparte,
    vl_lancamento,
    nr_dias_atraso
from {{ ref('int_lancamento__enriquecido') }}
where fl_vencido
