// Upload helpers (PNL-03.4): client-side checks and API error messages.
import { describe, expect, it } from "vitest"
import {
  erroArquivoKey,
  LIMITE_BYTES,
  problemaArquivo,
  rotuloTamanho,
} from "../../app/utils/painel/arquivos"

const fail = (status: number) => Object.assign(new Error("failed"), { response: { status } })

describe("dashboard file checks", () => {
  it.each([
    [{ name: "lancamentos.CSV", size: 10 }, null],
    [{ name: "planilha.xlsx", size: LIMITE_BYTES }, null],
    [{ name: "planilha.xls", size: 10 }, "painel.arquivos.erros.tipo"],
    [{ name: "vazio.csv", size: 0 }, "painel.arquivos.erros.vazio"],
    [{ name: "grande.csv", size: LIMITE_BYTES + 1 }, "painel.arquivos.erros.tamanho"],
  ])("%o -> %s", (file, key) => {
    expect(problemaArquivo(file)).toBe(key)
  })

  it.each([
    [413, "tamanho"],
    [415, "tipo"],
    [422, "conteudo"],
    [503, "indisponivel"],
    [500, "enviar"],
  ])("maps %i", (status, key) => {
    expect(erroArquivoKey(fail(status), "enviar")).toBe(`painel.arquivos.erros.${key}`)
  })

  it("formats sizes in pt-BR", () => {
    expect(rotuloTamanho(512)).toBe("512 B")
    expect(rotuloTamanho(1536)).toBe("1,5 KB")
    expect(rotuloTamanho(2.5 * 1024 * 1024)).toBe("2,5 MB")
  })
})
