// Dashboard files page (PNL-03.4) in the Nuxt runtime, with the API composables mocked.
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime"
import { flushPromises } from "@vue/test-utils"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearNuxtData } from "#imports"
import ArquivosPage from "../../app/pages/clientes/[id]/arquivos.vue"

const clients = vi.hoisted(() => ({ get: vi.fn() }))
const uploads = vi.hoisted(() => ({ list: vi.fn(), upload: vi.fn() }))
mockNuxtImport("useClients", () => () => clients)
mockNuxtImport("useDashboardUploads", () => () => uploads)
// The page reads the client id from the route; the test router has no dynamic pages.
const { ID } = vi.hoisted(() => ({ ID: "7d1f0c2a-1111-4222-8333-444455556666" }))
mockNuxtImport("useRoute", () => () => ({ params: { id: ID }, query: {} }))

const ROUTE = `/clientes/${ID}/arquivos`
const ITEM = {
  id: "9e9e9e9e-1111-4222-8333-444455556666",
  clientId: ID,
  originalFilename: "lancamentos-exemplo.csv",
  sizeBytes: 2048,
  status: "processed",
  createdAt: "2026-11-30T13:00:00.000Z",
  retainUntil: "2027-02-28T13:00:00.000Z",
}
const fail = (status: number) => Object.assign(new Error("failed"), { response: { status } })

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

async function pick(w: { find: (s: string) => { element: Element } }, file: File) {
  const el = w.find('input[type="file"]').element as HTMLInputElement
  Object.defineProperty(el, "files", { value: [file], configurable: true })
  el.dispatchEvent(new Event("change"))
  await settle()
}

beforeEach(() => {
  clearNuxtData()
  for (const fn of [clients.get, uploads.list, uploads.upload]) fn.mockReset()
  clients.get.mockResolvedValue({ legalName: "Empresa Fictícia de Testes Ltda" })
  uploads.list.mockResolvedValue({ items: [ITEM] })
})

describe("dashboard files page", () => {
  it("lists recent uploads with status and dates", async () => {
    const w = await mountSuspended(ArquivosPage, { route: ROUTE })
    expect(w.find("h1").text()).toBe("Arquivos do painel")
    expect(w.find("label[for=arquivo-painel]").exists()).toBe(true)
    const row = w.find("tbody tr").text()
    expect(row).toContain("lancamentos-exemplo.csv")
    expect(row).toContain("2 KB")
    expect(row).toContain("Processado")
    expect(row).toContain("30/11/2026")
    expect(w.find("caption").text()).toBe("Arquivos enviados para este cliente")
    const card = w.find("[data-cards] li").text()
    expect(card).toContain("lancamentos-exemplo.csv")
    expect(card).toContain("Processado")
    expect(card).toContain("28/02/2027")
  })

  it("rejects a wrong type before uploading", async () => {
    const w = await mountSuspended(ArquivosPage, { route: ROUTE })
    await pick(w, new File(["x"], "notas.pdf", { type: "application/pdf" }))
    expect(w.find("[role=alert]").text()).toContain("Envie um arquivo .csv ou .xlsx")
    expect(uploads.upload).not.toHaveBeenCalled()
  })

  it("uploads, announces it and refreshes the list", async () => {
    uploads.upload.mockResolvedValue(ITEM)
    const w = await mountSuspended(ArquivosPage, { route: ROUTE })
    const file = new File(["a;b"], "novo.csv", { type: "text/csv" })
    await pick(w, file)
    expect(uploads.upload).toHaveBeenCalledWith(ID, file, expect.any(Function))
    expect(w.find("[data-upload-status]").text()).toBe("Arquivo novo.csv enviado.")
    expect(uploads.list).toHaveBeenCalledTimes(2)
  })

  it("explains that the dashboard is not deployed (503)", async () => {
    uploads.upload.mockRejectedValue(fail(503))
    const w = await mountSuspended(ArquivosPage, { route: ROUTE })
    await pick(w, new File(["a"], "novo.xlsx"))
    expect(w.find("[role=alert]").text()).toContain("Painel não implantado para este escritório.")
  })

  it("shows the empty state", async () => {
    uploads.list.mockResolvedValue({ items: [] })
    const w = await mountSuspended(ArquivosPage, { route: ROUTE })
    expect(w.text()).toContain("Nenhum arquivo enviado ainda.")
  })
})
