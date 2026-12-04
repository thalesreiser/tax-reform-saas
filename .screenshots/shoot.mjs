// Temporary preview tool (branch ci/web-screenshots, never merged): serves the built web app against
// a mocked API and saves screenshots of the main screens, desktop and mobile, light and dark.
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"

const WEB = "http://localhost:3000"
const API_PORT = 4010
const COOKIE = { name: "trs.session_token", value: "preview-session" }
const INVITATION_ID = "0b6f2c1e-5d4a-4f3b-9c2d-1a2b3c4d5e6f"
const session = {
  user: { id: "u1", email: "ana@escritorio-exemplo.com.br", name: "Ana Exemplo", emailVerified: true },
  session: { activeOrganizationId: "o1" },
}


// Fictional data only (CNPJ below is a made-up placeholder, not a real company).
const blankProfile = (clientId) => ({
  clientId, version: 0, regime: null, regimeHint: "simples_nacional", regimeConfirmed: false,
  simplesAnnex: null, rbt12: null, mainCnae: null, secondaryCnaes: [], uf: null, municipalityCode: null,
  revenue12m: null, payroll12m: null, salesMix: [], creditablePurchases: [], proLabore12m: null,
  individualContributors12m: null, ratPercent: null, fap: null, fpasCode: null, cprbOption: null,
  presumptionActivity: null, accountingProfit12m: null, irpjAdditions12m: null, irpjExclusions12m: null,
  irpjPriorLosses: null, csllAdditions12m: null, csllExclusions12m: null, csllPriorLosses: null,
  stProducts: [], stateBenefits: [], updatedAt: null,
})
const clients = {
  "c-empty": { id: "c-empty", cnpj: "00000000000191", legalName: "Padaria Fictícia Exemplo Ltda", tradeName: "Padaria Exemplo", registrationStatus: "ATIVA", taxRegime: "simples_nacional", lookup: null, notes: null },
  "c-partial": { id: "c-partial", cnpj: "11111111000111", legalName: "Oficina Demonstração Fictícia Ltda", tradeName: "Oficina Demo", registrationStatus: "ATIVA", taxRegime: "simples_nacional", lookup: null, notes: null },
}
const profiles = {
  "c-empty": blankProfile("c-empty"),
  "c-partial": { ...blankProfile("c-partial"), version: 3, regime: "simples_nacional", regimeConfirmed: true,
    mainCnae: "4520001", secondaryCnaes: ["4530703"], uf: "RJ", municipalityCode: "3304557",
    revenue12m: "1250000.00", rbt12: "1180000.00", simplesAnnex: "I", updatedAt: "2026-12-01T12:00:00Z" },
}


function send(req, res, status, body, extra = {}) {
  res.writeHead(status, {
    ...extra,
    "content-type": status >= 400 ? "application/problem+json" : "application/json",
    "access-control-allow-origin": WEB,
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type,if-match",
    "access-control-expose-headers": "etag",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,OPTIONS",
  })
  res.end(body === undefined ? "" : JSON.stringify(body))
}

const api = createServer((req, res) => {
  if (req.method === "OPTIONS") return send(req, res, 204)
  const url = new URL(req.url ?? "/", "http://api.preview")
  const signedIn = (req.headers.cookie ?? "").includes(`${COOKIE.name}=${COOKIE.value}`)
  if (url.pathname === "/api/auth/get-session") return send(req, res, 200, signedIn ? session : null)
  if (url.pathname === "/api/auth/organization/get-invitation") {
    if (!signedIn) return send(req, res, 401, { status: 401, title: "Unauthorized" })
    return send(req, res, 200, {
      id: INVITATION_ID,
      email: session.user.email,
      role: "accountant",
      organizationName: "Contabilidade Exemplo",
    })
  }
  if (!signedIn) return send(req, res, 401, { status: 401, title: "Unauthorized" })
  if (url.pathname === "/office") return send(req, res, 200, { id: "o1", name: "Escritório Contábil Exemplo", role: "owner" })
  const m = url.pathname.match(/^\/v1\/clients\/([^/]+)(\/fiscal-profile)?$/)
  if (m && clients[m[1]]) {
    if (!m[2]) return send(req, res, 200, clients[m[1]])
    const p = profiles[m[1]]
    if (req.method === "PUT") {
      let raw = ""
      req.on("data", (c) => (raw += c))
      req.on("end", () => {
        const next = { ...p, ...JSON.parse(raw || "{}"), clientId: p.clientId, version: p.version + 1 }
        send(req, res, 200, next, { etag: `"${next.version}"` })
      })
      return
    }
    return send(req, res, 200, p, { etag: `"${p.version}"` })
  }
  if (url.pathname === "/v1/clients") return send(req, res, 200, { items: Object.values(clients), page: 1, pageSize: 20, total: 2 })
  return send(req, res, 404, { status: 404 })
})
await new Promise((r) => api.listen(API_PORT, "127.0.0.1", r))

const web = spawn("node", ["apps/web/.output/server/index.mjs"], {
  env: { ...process.env, PORT: "3000", NUXT_PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}` },
  stdio: "inherit",
})
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(WEB)).ok) break } catch {}
  await new Promise((r) => setTimeout(r, 1000))
}

const viewports = [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]
mkdirSync("shots", { recursive: true })
const browser = await chromium.launch()
const settle = async (page) => { await page.waitForLoadState("networkidle"); await page.waitForTimeout(700) }
const navTo = async (page, n) => { await page.locator("nav ol li button").nth(n).click(); await settle(page) }
for (const scheme of ["light", "dark"]) {
  for (const [vName, viewport] of viewports) {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, locale: "pt-BR", isMobile: vName === "mobile" })
    await ctx.addCookies([{ ...COOKIE, domain: "localhost", path: "/" }, { ...COOKIE, domain: "127.0.0.1", path: "/" }])
    const shot = async (page, name) => {
      try { await page.screenshot({ path: `shots/${name}-${vName}-${scheme}.png`, fullPage: true }) }
      catch (e) { console.error("shot failed", name, e) }
    }
    const open = async (cid) => { const page = await ctx.newPage(); await page.goto(`${WEB}/clientes/${cid}/perfil-fiscal`, { waitUntil: "networkidle" }); await page.waitForTimeout(800); return page }
    const run = async (label, fn) => { try { await fn() } catch (e) { console.error("step failed", label, vName, scheme, e) } }

    await run("empty", async () => {
      const page = await open("c-empty")
      await shot(page, "01-regime-step-empty-profile")
      await page.close()
    })
    await run("partial", async () => {
      const page = await open("c-partial")
      await shot(page, "00-resume-on-first-missing-step-payroll")
      await navTo(page, 0); await shot(page, "02-regime-step-filled")
      await navTo(page, 1); await shot(page, "03-activity-location-step")
      await navTo(page, 2); await shot(page, "04-revenue-step")
      await navTo(page, 3); await shot(page, "05-payroll-step")
      await navTo(page, 1)
      await page.locator('input[name="mainCnae"], [name="mainCnae"] input').first().fill("123")
      await page.locator('button[type="submit"]').click()
      await page.waitForTimeout(800)
      await shot(page, "06-validation-error-activity-cnae")
      await page.close()
    })
    await ctx.close()
  }
}
await browser.close()
web.kill()
api.close()
