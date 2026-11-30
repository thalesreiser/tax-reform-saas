-- Grain: one row per category and entry type (id_categoria).

select distinct
    id_categoria,
    nm_categoria,
    tp_lancamento
from {{ ref('int_lancamento__enriquecido') }}
