import { errorStatus } from "../auth"

// Upload screen of a client's dashboard files (PNL-03.4): client-side checks mirroring the API
// (apps/api/src/dashboard/uploads.ts), error messages and labels. The API checks the bytes again.

export const STATUS_ARQUIVO = ["pending", "processed", "failed", "expired"] as const
export type StatusArquivo = (typeof STATUS_ARQUIVO)[number]

/** Item of GET /v1/clients/:id/dashboard-uploads. */
export interface ArquivoPainel {
  id: string
  clientId: string
  originalFilename: string
  sizeBytes: number
  status: StatusArquivo
  createdAt: string
  retainUntil: string
}

export const LIMITE_BYTES = 10 * 1024 * 1024
export const EXTENSOES = [".csv", ".xlsx"] as const
/** `accept` of the file picker: extensions plus the MIME types browsers report for them. */
export const ACEITOS = [
  ...EXTENSOES,
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
].join(",")

/** Message key when the file cannot be sent, null when it can. */
export function problemaArquivo(file: { name: string; size: number }): string | null {
  const nome = file.name.toLowerCase()
  if (!EXTENSOES.some((ext) => nome.endsWith(ext))) return "painel.arquivos.erros.tipo"
  if (file.size === 0) return "painel.arquivos.erros.vazio"
  if (file.size > LIMITE_BYTES) return "painel.arquivos.erros.tamanho"
  return null
}

export function erroArquivoKey(error: unknown, acao: "enviar" | "carregar"): string {
  const status = errorStatus(error)
  if (status === undefined) return "painel.arquivos.erros.rede"
  const porStatus: Record<number, string> = {
    403: "semPermissao",
    404: "naoEncontrado",
    413: "tamanho",
    415: "tipo",
    422: "conteudo",
    503: "indisponivel",
  }
  return `painel.arquivos.erros.${porStatus[status] ?? acao}`
}

const bytes = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 })
export function rotuloTamanho(n: number): string {
  if (n < 1024) return `${String(n)} B`
  if (n < 1024 * 1024) return `${bytes.format(n / 1024)} KB`
  return `${bytes.format(n / 1024 / 1024)} MB`
}

const data = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
})
const dia = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" })
export const rotuloDataHora = (iso: string) => data.format(new Date(iso))
export const rotuloData = (iso: string) => dia.format(new Date(iso))

export const corStatus: Record<StatusArquivo, "neutral" | "success" | "error" | "warning"> = {
  pending: "warning",
  processed: "success",
  failed: "error",
  expired: "neutral",
}
