import type { SharedSimulation } from "~/utils/shared-simulation"

/** Public read of a shared simulation (BE-02.6): no login, no cookies, no referrer. */
export function useSharedSimulation() {
  const { apiUrl } = useRuntimeConfig().public
  return {
    get: (token: string) =>
      $fetch<SharedSimulation>(`/v1/shared/simulations/${encodeURIComponent(token)}`, {
        baseURL: apiUrl,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        retry: 0,
      }),
  }
}
