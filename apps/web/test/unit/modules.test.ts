// Module entitlement helper (BE-04.3).
import { describe, expect, it } from "vitest"
import { hasModule } from "../../app/utils/auth"

describe("hasModule", () => {
  it("is true only when the office lists the module", () => {
    expect(hasModule({ modules: ["painel"] }, "painel")).toBe(true)
    expect(hasModule({ modules: ["painel"] }, "relatorios")).toBe(false)
    expect(hasModule({ modules: [] }, "painel")).toBe(false)
  })

  it("treats no office as no module", () => {
    expect(hasModule(null, "painel")).toBe(false)
    expect(hasModule(undefined, "painel")).toBe(false)
  })
})
