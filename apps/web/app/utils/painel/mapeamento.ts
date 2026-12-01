import {
  CANONICAL_COLUMNS,
  DASHBOARD_KPIS,
  dashboardMappingSchema,
  REQUIRED_COLUMNS,
  type DashboardMapping,
  type DashboardMappingInput,
} from "@trs/shared-types"
import { errorStatus } from "../auth"

// Mapping screen of a client's dashboard source (PNL-03.4): form state <-> the shared zod schema,
// validation messages and API errors. Plain module, so the unit tests exercise it directly.

export type TipoFonte = DashboardMapping["tipo"]
export type ColunaCanonica = (typeof CANONICAL_COLUMNS)[number]
export type Kpi = (typeof DASHBOARD_KPIS)[number]

export interface EstadoMapeamento {
  tipo: TipoFonte
  colunas: Record<ColunaCanonica, string>
  formato_numero: DashboardMapping["formato_numero"]
  formato_data: DashboardMapping["formato_data"]
  regime: DashboardMapping["regime"]
  kpis_ativos: Kpi[]
}

/** Response of GET/PUT /v1/clients/:id/dashboard-mapping (version 0 while none is stored). */
export interface RespostaMapeamento {
  clientId: string
  version: number
  config: DashboardMapping | null
  updatedAt: string | null
}

type ColunasInput = Extract<DashboardMappingInput, { tipo: "csv" | "xlsx" }>["mapeamento_colunas"]

export const obrigatoria = (coluna: ColunaCanonica) =>
  (REQUIRED_COLUMNS as readonly string[]).includes(coluna)

/** Form state from a stored mapping; defaults (CSV, br, dd/mm/aaaa, caixa, every KPI) otherwise. */
export function estadoInicial(config: DashboardMapping | null): EstadoMapeamento {
  const colunas = Object.fromEntries(CANONICAL_COLUMNS.map((c) => [c, ""])) as Record<
    ColunaCanonica,
    string
  >
  if (config && config.tipo !== "contaazul") {
    for (const c of CANONICAL_COLUMNS) colunas[c] = config.mapeamento_colunas[c] ?? ""
  }
  return {
    tipo: config?.tipo ?? "csv",
    colunas,
    formato_numero: config?.formato_numero ?? "br",
    formato_data: config?.formato_data ?? "dd/mm/aaaa",
    regime: config?.regime ?? "caixa",
    kpis_ativos: config ? [...config.kpis_ativos] : [...DASHBOARD_KPIS],
  }
}

/**
 * Request body for PUT. Blank optional columns are left out; file options the screen does not
 * edit (separador, aba, encoding) are kept from the stored mapping.
 */
export function corpoMapeamento(
  estado: EstadoMapeamento,
  anterior: DashboardMapping | null,
): DashboardMappingInput {
  const comum = {
    formato_numero: estado.formato_numero,
    formato_data: estado.formato_data,
    regime: estado.regime,
    // Keeps the canonical order whatever order the boxes were ticked in.
    kpis_ativos: DASHBOARD_KPIS.filter((k) => estado.kpis_ativos.includes(k)),
  }
  if (estado.tipo === "contaazul") return { tipo: "contaazul", ...comum }
  const colunas = CANONICAL_COLUMNS.map((c) => [c, estado.colunas[c].trim()] as const).filter(
    ([c, v]) => v !== "" || obrigatoria(c),
  )
  const extras =
    anterior && anterior.tipo !== "contaazul"
      ? {
          ...(anterior.separador === undefined ? {} : { separador: anterior.separador }),
          ...(anterior.aba === undefined ? {} : { aba: anterior.aba }),
          ...(anterior.encoding === undefined ? {} : { encoding: anterior.encoding }),
        }
      : {}
  return {
    tipo: estado.tipo,
    mapeamento_colunas: Object.fromEntries(colunas) as ColunasInput,
    ...extras,
    ...comum,
  }
}

export interface ErroCampo {
  name: string
  message: string
}

/** Checks the body with the shared schema; errors use the form field names (`colunas.x`). */
export function validarMapeamento(
  estado: EstadoMapeamento,
  anterior: DashboardMapping | null,
  t: (key: string) => string,
): ErroCampo[] {
  const result = dashboardMappingSchema.safeParse(corpoMapeamento(estado, anterior))
  if (result.success) return []
  return result.error.issues.map((issue) => {
    const [raiz, campo] = issue.path.map(String)
    if (raiz === "mapeamento_colunas" && campo) {
      const chave = issue.code === "too_big" ? "longa" : "coluna"
      return { name: `colunas.${campo}`, message: t(`painel.mapeamento.erros.${chave}`) }
    }
    if (raiz === "kpis_ativos") {
      return { name: "kpis_ativos", message: t("painel.mapeamento.erros.kpis") }
    }
    return { name: raiz ?? "tipo", message: t("painel.mapeamento.erros.invalido") }
  })
}

/** pt-BR message key of a failed load or save. 412/428: the mapping changed elsewhere. */
export function erroMapeamentoKey(error: unknown, acao: "carregar" | "salvar"): string {
  const status = errorStatus(error)
  if (status === undefined) return "painel.mapeamento.erros.rede"
  if (status === 412 || status === 428) return "painel.mapeamento.erros.conflito"
  if (status === 404) return "painel.mapeamento.erros.naoEncontrado"
  if (status === 403) return "painel.mapeamento.erros.semPermissao"
  if (status === 400 && acao === "salvar") return "painel.mapeamento.erros.recusado"
  return `painel.mapeamento.erros.${acao}`
}
