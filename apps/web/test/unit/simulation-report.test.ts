// Branded simulation printout (BE-02.5).
import { describe, expect, it } from "vitest"
import { reportFileTitle } from "../../app/utils/simulation-report"

describe("reportFileTitle", () => {
  const date = new Date(2026, 11, 14, 10, 30)

  it("joins prefix, subject and date as a file-name friendly title", () => {
    expect(reportFileTitle("Simulação", "ACME Ltda", date)).toBe(
      "Simulação – ACME Ltda – 14-12-2026",
    )
  })

  it("drops a missing or blank subject", () => {
    expect(reportFileTitle("Simulação", null, date)).toBe("Simulação – 14-12-2026")
    expect(reportFileTitle("Simulação", "  ", date)).toBe("Simulação – 14-12-2026")
  })

  it("replaces characters a file name cannot hold", () => {
    expect(reportFileTitle("Simulação", 'A/B: "C"?', date)).toBe(
      "Simulação – A B C – 14-12-2026",
    )
  })
})
