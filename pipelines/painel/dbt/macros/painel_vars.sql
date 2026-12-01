{# Reference date as a SQL expression: var dt_referencia (YYYY-MM-DD) or current_date. #}
{% macro dt_referencia() %}
    {%- set valor = var('dt_referencia', none) -%}
    {%- if valor -%} date '{{ valor }}' {%- else -%} current_date {%- endif -%}
{% endmacro %}

{# RN-01 basis (Q-02): caixa uses dt_pagamento, competencia uses dt_competencia. #}
{% macro regime() %}
    {%- set valor = var('regime', 'caixa') | string | lower -%}
    {%- if valor not in ['caixa', 'competencia'] -%}
        {{ exceptions.raise_compiler_error('var regime must be caixa or competencia, got ' ~ valor) }}
    {%- endif -%}
    {{- return(valor) -}}
{% endmacro %}
