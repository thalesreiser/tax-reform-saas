import { describe, expect, it } from "vitest"
import {
  defaultScenarios,
  pendingSteps,
  simulationErrorKey,
  simulationRequest,
  simulationSchema,
} from "../../app/utils/simulation"

const t = (key: string) => key
const base = { scenarios: defaultScenarios(), fromYear: 2026, toYear: 2033, label: "" }

describe("simulation form", () => {
  it("builds the request in scenario order with a null blank label", () => {
    const body = simulationRequest(
      { ...base, scenarios: ["lucro_real", "simples_nacional"], label: "  Base  " },
      4,
    )
    expect(body).toEqual({
      profileVersion: 4,
      scenarios: ["simples_nacional", "lucro_real"],
      fromYear: 2026,
      toYear: 2033,
      label: "Base",
    })
    expect(simulationRequest(base, 1).label).toBeNull()
  })

  it("requires a scenario and an ordered year range", () => {
    const schema = simulationSchema(t)
    expect(schema.safeParse(base).success).toBe(true)
    expect(schema.safeParse({ ...base, scenarios: [] }).success).toBe(false)
    expect(schema.safeParse({ ...base, fromYear: 2030, toYear: 2027 }).success).toBe(false)
  })

  it("lists the wizard steps that hold missing fields, once and in order", () => {
    const steps = pendingSteps({
      complete: false,
      needs: {
        currentTaxes: [
          { field: "salesMix[1].ncm", problem: "missing" },
          { field: "uf", problem: "missing" },
          { field: "regime", problem: "unconfirmed" },
        ],
        reform: [{ field: "uf", problem: "missing" }],
      },
    })
    expect(steps).toEqual(["regime", "activity", "sales"])
  })

  it("maps API errors to messages", () => {
    expect(simulationErrorKey(new Error("offline"))).toBe("clients.errors.network")
    expect(simulationErrorKey({ status: 412 })).toBe("simulation.errors.stale")
    expect(simulationErrorKey({ status: 422 })).toBe("simulation.errors.incomplete")
    expect(simulationErrorKey({ status: 404 })).toBe("simulation.errors.unavailable")
    expect(simulationErrorKey({ status: 500 })).toBe("clients.errors.generic")
  })
})
