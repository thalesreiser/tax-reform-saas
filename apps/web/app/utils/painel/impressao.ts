// Print support for the financial dashboard (PNL-03.3), as in the approved painel-clientes demo:
// every chart is rendered before printing and the paper is always the light theme.

/** "dd/mm/aaaa hh:mm" in pt-BR, for the "Gerado em" line of the printout. */
export function rotuloGeradoEm(data: Date): string {
  const dia = data.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
  const hora = data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
  return `${dia} ${hora}`
}

interface RaizTema {
  classList: Pick<DOMTokenList, "add" | "contains" | "remove">
}

type Preparo = () => Promise<void>
const preparos = new Set<Preparo>()

/** Registers how a lazy chart renders itself before printing; returns the unregister function. */
export function aoPrepararImpressao(preparo: Preparo): () => void {
  preparos.add(preparo)
  return () => preparos.delete(preparo)
}

/** Renders every chart still waiting for the viewport, so the printout has all of them. */
export async function renderizarTodos(): Promise<void> {
  await Promise.all([...preparos].map((preparo) => preparo()))
}

/**
 * Forces the light theme while printing (paper is white even in dark mode): removes the `dark`
 * class from the root element and returns the function that puts it back.
 */
export function forcarTemaClaro(raiz: RaizTema): () => void {
  if (!raiz.classList.contains("dark")) return () => {}
  raiz.classList.remove("dark")
  return () => raiz.classList.add("dark")
}

interface AlvoImpressao {
  addEventListener(tipo: "beforeprint" | "afterprint", fn: () => void): void
  removeEventListener(tipo: "beforeprint" | "afterprint", fn: () => void): void
}

/**
 * Wires the print events (button and Ctrl+P alike): `antes` runs on beforeprint and the light theme
 * is forced until afterprint. Returns the function that removes the listeners.
 */
export function registrarImpressao(
  alvo: AlvoImpressao,
  raiz: RaizTema,
  antes: () => void,
): () => void {
  let restaurar = () => {}
  const antesImprimir = () => {
    restaurar = forcarTemaClaro(raiz)
    antes()
  }
  const depoisImprimir = () => {
    restaurar()
    restaurar = () => {}
  }
  alvo.addEventListener("beforeprint", antesImprimir)
  alvo.addEventListener("afterprint", depoisImprimir)
  return () => {
    alvo.removeEventListener("beforeprint", antesImprimir)
    alvo.removeEventListener("afterprint", depoisImprimir)
  }
}

/** Print button: renders the lazy charts first, then opens the browser's print dialog. */
export async function imprimirPainel(imprimir: () => void = () => window.print()): Promise<void> {
  await renderizarTodos()
  imprimir()
}
