// Shared simulation as GET /v1/shared/simulations/:token returns it (BE-02.6). Fictional values.
import type { SharedSimulation } from "../../../app/utils/shared-simulation"
import { SIMULATION as S } from "./simulation-result"

export const SHARED: SharedSimulation = {
  label: S.label,
  scenarios: S.scenarios,
  fromYear: S.fromYear,
  toYear: S.toYear,
  result: S.result,
  engineTags: S.engineTags,
  ruleVersions: S.ruleVersions,
  provisional: S.provisional,
  createdAt: S.createdAt,
  expiresAt: "2026-12-11T12:00:00.000Z",
}
/** A token in the shape the API issues (43 base64url characters); fictional. */
export const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE"
