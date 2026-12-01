-- Grain: one row per bank account (id_conta).

select distinct
    id_conta,
    nm_conta
from {{ ref('int_lancamento__enriquecido') }}
