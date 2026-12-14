/** Link created by POST …/share-links (BE-02.6); the token is returned only here. */
export interface CreatedShareLink {
  id: string
  simulationId: string
  status: "active" | "revoked" | "expired"
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  token: string
}

/** Share links of a stored simulation (BE-02.6), for the office. */
export function useShareLinks() {
  const { apiUrl } = useRuntimeConfig().public
  const api = $fetch.create({ baseURL: apiUrl, credentials: "include", retry: 0 })
  const base = (id: string, simulationId: string) =>
    `/v1/clients/${encodeURIComponent(id)}/simulations/${encodeURIComponent(simulationId)}/share-links`
  return {
    /** Default lifetime set by the API (7 days). */
    create: (id: string, simulationId: string) =>
      api<CreatedShareLink>(base(id, simulationId), { method: "POST", body: {} }),
  }
}
