import type {
  ProfileCompleteness,
  SimulationCreated,
  SimulationRequest,
} from "~/utils/simulation"

/**
 * Simulation API of a client. `run` targets the endpoint proposed for BE-02.4, which does not
 * exist yet: until it ships the API answers 404 and the form shows that simulation is unavailable.
 */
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
    /** Pending BE-02.4: POST /v1/clients/:id/simulations with the proposed body. */
    run: (id: string, body: SimulationRequest) =>
      api<SimulationCreated>(`${base(id)}/simulations`, { method: "POST", body }),
  }
}
