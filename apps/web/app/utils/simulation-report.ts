// Branded printout of a simulation result (BE-02.5, RF-08). The PDF comes from the browser's print
// dialog ("Salvar como PDF"), reusing the dashboard print support (PNL-03.3), so no server-side PDF
// engine is needed. Plain module, so the unit tests exercise it directly.

/** Characters that are not allowed in a file name on Windows or macOS. */
const UNSAFE = /[\\/:*?"<>|]+/g

/**
 * Document title while printing: browsers use it as the suggested PDF file name, e.g.
 * "Simulação – ACME Ltda – 14-12-2026". Unsafe characters become spaces.
 */
export function reportFileTitle(prefix: string, subject: string | null, date: Date): string {
  const day = date
    .toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })
    .replaceAll("/", "-")
  return [prefix, subject?.trim(), day]
    .filter((part): part is string => Boolean(part))
    .map((part) => part.replace(UNSAFE, " ").replace(/\s+/g, " ").trim())
    .join(" – ")
}
