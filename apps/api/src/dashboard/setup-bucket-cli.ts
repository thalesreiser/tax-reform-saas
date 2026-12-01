/**
 * Creates or validates the private dashboard bucket of ONE office (idempotent), as a step of the
 * office's onboarding (docs/runbooks/painel-implantacao.md):
 *   node dist/dashboard/setup-bucket-cli.js --office-id <uuid>
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Refuses a bucket that exists and is public.
 */
import { parseArgs } from "node:util"
import { z } from "zod"
import { officeBucket } from "./storage.js"
import { UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "./uploads.js"

const { values } = parseArgs({ options: { "office-id": { type: "string" } } })
const officeId = z.uuid().safeParse(values["office-id"])
const base = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!officeId.success || base === undefined || key === undefined || key === "") {
  console.error("Pass --office-id <uuid> and set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
  process.exit(2)
}
const bucket = officeBucket(officeId.data)
const headers = { authorization: `Bearer ${key}`, apikey: key, "content-type": "application/json" }
const settings = {
  public: false,
  file_size_limit: UPLOAD_MAX_BYTES,
  allowed_mime_types: Object.values(UPLOAD_TYPES),
}

const found = await fetch(new URL(`/storage/v1/bucket/${bucket}`, base), { headers })
if (found.ok) {
  const existing = (await found.json()) as { public: boolean; file_size_limit: number | null }
  if (existing.public) {
    console.error(`REFUSED: bucket ${bucket} exists and is PUBLIC. Follow the runbook's rollback.`)
    process.exit(1)
  }
  if (existing.file_size_limit !== UPLOAD_MAX_BYTES) {
    console.error(`WARNING: bucket ${bucket} has size limit ${existing.file_size_limit ?? "none"}.`)
  }
  process.stdout.write(`OK: bucket ${bucket} exists and is private.\n`)
  process.exit(0)
}

const created = await fetch(new URL("/storage/v1/bucket", base), {
  method: "POST",
  headers,
  body: JSON.stringify({ id: bucket, name: bucket, ...settings }),
})
if (!created.ok) {
  console.error(`FAILED: creating bucket ${bucket} answered status ${created.status}.`)
  process.exit(1)
}
process.stdout.write(`OK: bucket ${bucket} created (private, ${UPLOAD_MAX_BYTES} bytes).\n`)
