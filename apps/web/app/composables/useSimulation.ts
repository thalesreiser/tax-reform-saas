import type { ProfileCompleteness, SimulationCreated, SimulationRequest } from "~/utils/simulation"
import type { SimulationDetail } from "~/utils/simulation-result"
import type { SimulationComparison, SimulationSummary } from "~/utils/simulation-compare"

/** Simulation API of a client (BE-02.4): run, store, list, reopen and compare simulations. */
export function useSimulation() {
  const { apiUrl } = useRuntimeConfig().public
  const api = $fetch.create({
    baseURL: apiUrl,
    credentials: "include",
    retry: 0,
    headers: import.meta.server ? useRequestHeaders(["cookie"]) : {},
  })
  const base = (id: string) => `/v1/clients/${encodeURIComponent(id)}`
  return {
    completeness: (id: string) =>
      api<ProfileCompleteness>(`${base(id)}/fiscal-profile/completeness`),
    run: (id: string, body: SimulationRequest) =>
      api<SimulationCreated>(`${base(id)}/simulations`, { method: "POST", body }),
    detail: (id: string, simulationId: string) =>
      api<SimulationDetail>(`${base(id)}/simulations/${encodeURIComponent(simulationId)}`),
    list: (id: string) => api<{ items: SimulationSummary[] }>(`${base(id)}/simulations`),
    compare: (id: string, ids: string[]) =>
      api<SimulationComparison>(`${base(id)}/simulations/compare`, {
        query: { ids: ids.join(",") },
      }),
  }
}
