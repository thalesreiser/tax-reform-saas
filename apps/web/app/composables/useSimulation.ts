import type { ProfileCompleteness, SimulationCreated, SimulationRequest } from "~/utils/simulation"
import type { SimulationDetail } from "~/utils/simulation-result"

/** Simulation API of a client (BE-02.4): run and store a simulation, reopen a stored one. */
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
  }
}
