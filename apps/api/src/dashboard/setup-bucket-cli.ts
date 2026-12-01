/**
 * Creates the private bucket of the dashboard's raw files if it does not exist (idempotent):
 *   node dist/dashboard/setup-bucket-cli.js
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DASHBOARD_UPLOADS_BUCKET (default
 * dashboard-uploads). Fails if a bucket with that name exists and is public. See apps/api/README.md.
 */
import { UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "./uploads.js"

const base = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const bucket = process.env.DASHBOARD_UPLOADS_BUCKET ?? "dashboard-uploads"
if (base === undefined || key === undefined || key === "") {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
  process.exit(2)
}
const headers = { authorization: `Bearer ${key}`, apikey: key, "content-type": "application/json" }

const found = await fetch(new URL(`/storage/v1/bucket/${encodeURIComponent(bucket)}`, base), {
  headers,
})
if (found.ok) {
  const { public: isPublic } = (await found.json()) as { public: boolean }
  if (isPublic) {
    console.error(`Bucket ${bucket} exists and is PUBLIC; make it private in the dashboard.`)
    process.exit(1)
  }
  process.stdout.write(`Bucket ${bucket} exists and is private.\n`)
  process.exit(0)
}

const created = await fetch(new URL("/storage/v1/bucket", base), {
  method: "POST",
  headers,
  body: JSON.stringify({
    id: bucket,
    name: bucket,
    public: false,
    file_size_limit: UPLOAD_MAX_BYTES,
    allowed_mime_types: Object.values(UPLOAD_TYPES),
  }),
})
if (!created.ok) {
  console.error(`Creating bucket ${bucket} failed with status ${created.status}.`)
  process.exit(1)
}
process.stdout.write(`Bucket ${bucket} created (private).\n`)
