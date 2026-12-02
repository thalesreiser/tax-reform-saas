// Print helpers of the financial dashboard (PNL-03.3).
import { describe, expect, it, vi } from "vitest"
import {
  aoPrepararImpressao,
  forcarTemaClaro,
  imprimirPainel,
  registrarImpressao,
  renderizarTodos,
  rotuloGeradoEm,
} from "../../app/utils/painel/impressao"

function raiz(...classes: string[]) {
  const lista = new Set(classes)
  return {
    lista,
    classList: {
      add: (c: string) => void lista.add(c),
      remove: (c: string) => void lista.delete(c),
      contains: (c: string) => lista.has(c),
    },
  }
}

function alvo() {
  const ouvintes = new Map<string, () => void>()
  return {
    ouvintes,
    addEventListener: (tipo: string, fn: () => void) => void ouvintes.set(tipo, fn),
    removeEventListener: (tipo: string) => void ouvintes.delete(tipo),
    disparar: (tipo: string) => ouvintes.get(tipo)?.(),
  }
}

describe("rotuloGeradoEm", () => {
  it("formats dd/mm/aaaa hh:mm", () => {
    expect(rotuloGeradoEm(new Date(2026, 10, 5, 9, 7))).toBe("05/11/2026 09:07")
  })
})

describe("forcarTemaClaro", () => {
  it("removes dark and restores it", () => {
    const r = raiz("dark")
    const restaurar = forcarTemaClaro(r)
    expect(r.lista.has("dark")).toBe(false)
    restaurar()
    expect(r.lista.has("dark")).toBe(true)
  })

  it("leaves the light theme alone", () => {
    const r = raiz()
    forcarTemaClaro(r)()
    expect(r.lista.has("dark")).toBe(false)
  })
})

describe("registrarImpressao", () => {
  it("forces light theme and runs the callback on beforeprint (Ctrl+P), restores on afterprint", () => {
    const r = raiz("dark")
    const a = alvo()
    const antes = vi.fn()
    const parar = registrarImpressao(a, r, antes)
    a.disparar("beforeprint")
    expect(antes).toHaveBeenCalledOnce()
    expect(r.lista.has("dark")).toBe(false)
    a.disparar("afterprint")
    expect(r.lista.has("dark")).toBe(true)
    parar()
    expect(a.ouvintes.size).toBe(0)
  })
})

describe("imprimirPainel", () => {
  it("waits for every lazy chart before printing", async () => {
    const ordem: string[] = []
    const cancelar = aoPrepararImpressao(async () => {
      await Promise.resolve()
      ordem.push("grafico")
    })
    await imprimirPainel(() => ordem.push("imprimir"))
    expect(ordem).toEqual(["grafico", "imprimir"])
    cancelar()
    ordem.length = 0
    await renderizarTodos()
    expect(ordem).toEqual([])
  })
})
