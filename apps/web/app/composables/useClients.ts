import type { ClientDashboard, DashboardMappingInput } from "@trs/shared-types"
import type { Client, ClientPage, CnpjRecord, RegistryField } from "~/utils/clients"
import type { CodeItem } from "~/utils/fiscal-mix"
import type { FiscalProfile } from "~/utils/fiscal-profile"
import type { RespostaMapeamento } from "~/utils/painel/mapeamento"

/** Notice shown on the list after a delete (kept in state, never in the URL: names are fiscal data). */
export const useClientsNotice = () => useState<string | null>("clients:notice", () => null)

/** `/v1/clients` and `/v1/cnpj` of the API, with the session cookie (see `useAuth`). */
export function useClients() {
  const { apiUrl } = useRuntimeConfig().public
  const api = $fetch.create({
    baseURL: apiUrl,
    credentials: "include",
    retry: 0,
    headers: import.meta.server ? useRequestHeaders(["cookie"]) : {},
  })
  return {
    list: (query: { q?: string; page: number; pageSize: number }) =>
      api<ClientPage>("/v1/clients", { query }),
    get: (id: string) => api<Client>(`/v1/clients/${encodeURIComponent(id)}`),
    lookup: (cnpj: string) => api<CnpjRecord>(`/v1/cnpj/${encodeURIComponent(cnpj)}`),
    create: (body: {
      cnpj: string
      legalName?: string
      tradeName?: string
      notes?: string
      lookup: boolean
    }) => api<Client>("/v1/clients", { method: "POST", body }),
    update: (
      id: string,
      body: { legalName: string; tradeName: string | null; notes: string | null },
    ) => api<Client>(`/v1/clients/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    /** Fetches the CNPJ again and updates the registry fields; `changed` lists what moved. */
    refreshRegistry: (id: string) =>
      api<{ client: Client; changed: RegistryField[] }>(
        `/v1/clients/${encodeURIComponent(id)}/registry-refresh`,
        { method: "POST" },
      ),
    /** Financial dashboard data; null (204) while the client has no successful load yet. */
    dashboard: async (id: string) =>
      (await api<ClientDashboard | null>(`/v1/clients/${encodeURIComponent(id)}/dashboard`)) ??
      null,
    dashboardMapping: (id: string) =>
      api<RespostaMapeamento>(`/v1/clients/${encodeURIComponent(id)}/dashboard-mapping`),
    /** Replaces the mapping; `version` (from GET) goes in If-Match, so a stale form gets 412. */
    saveDashboardMapping: (id: string, body: DashboardMappingInput, version: number) =>
      api<RespostaMapeamento>(`/v1/clients/${encodeURIComponent(id)}/dashboard-mapping`, {
        method: "PUT",
        body,
        headers: { "if-match": `"${String(version)}"` },
      }),
    fiscalProfile: (id: string) =>
      api<FiscalProfile>(`/v1/clients/${encodeURIComponent(id)}/fiscal-profile`),
    /** Replaces the profile; `version` goes in If-Match (0 for the first save), 412 when stale. */
    saveFiscalProfile: (id: string, body: Record<string, unknown>, version: number) =>
      api<FiscalProfile>(`/v1/clients/${encodeURIComponent(id)}/fiscal-profile`, {
        method: "PUT",
        body,
        headers: { "if-match": `"${String(version)}"` },
      }),
    /** NCM or NBS codes valid today matching a code prefix or description words. */
    searchCodes: async (kind: "ncm" | "nbs", q: string) =>
      (
        await api<{ data: { items: CodeItem[] } }>(`/v1/reference/${kind}`, {
          query: { q, pageSize: 20 },
        })
      ).data.items,
    /** CBS/IBS situations (CST) with their classifications (cClassTrib). */
    taxSituations: async () =>
      (
        await api<{ data: { codigo?: string; classificacoesTributarias?: CodeItem[] }[] }>(
          "/v1/reference/cst",
        )
      ).data,
    remove: (id: string) =>
      api<null>(`/v1/clients/${encodeURIComponent(id)}`, { method: "DELETE" }),
  }
}
