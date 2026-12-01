/**
 * Retention of the dashboard's raw files (ADR 010), for a scheduled job:
 *   node dist/dashboard/expire-uploads-cli.js --office-id <uuid> [--office-id <uuid> ...]
 * Env: JOB_DATABASE_URL (a login member of `trs_job`), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * DASHBOARD_UPLOADS_BUCKET. Prints counts only.
 */
import { parseArgs } from "node:util"
import { createDb, withOffice } from "../db/client.js"
import { supabaseStorage } from "./storage.js"
import { expireUploads } from "./uploads.js"

const { values } = parseArgs({ options: { "office-id": { type: "string", multiple: true } } })
const officeIds = values["office-id"] ?? []
const url = process.env.JOB_DATABASE_URL
if (url === undefined || officeIds.length === 0) {
  console.error("Set JOB_DATABASE_URL and pass at least one --office-id.")
  process.exit(2)
}

const db = createDb(url, { max: 1 })
const storage = supabaseStorage({
  url: process.env.SUPABASE_URL,
  bucket: process.env.DASHBOARD_UPLOADS_BUCKET ?? "dashboard-uploads",
})
let failed = 0
try {
  for (const officeId of officeIds) {
    try {
      const count = await withOffice(db, officeId, (tx) => expireUploads(tx, storage))
      process.stdout.write(`office ${officeId}: ${count} upload(s) expired\n`)
    } catch (error) {
      failed += 1
      console.error(`office ${officeId}: failed (${error instanceof Error ? error.message : "?"})`)
    }
  }
} finally {
  await db.close()
}
process.exit(failed === 0 ? 0 : 1)
