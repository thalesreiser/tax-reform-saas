import { and, inArray, lte } from "drizzle-orm"
import type { OfficeTx } from "../db/client.js"
import { dashboardUploads } from "../db/schema.js"
import { type UploadStorage, officeBucket } from "./storage.js"

/** Raw files are deleted this many days after the upload (ADR 010). */
export const UPLOAD_RETENTION_DAYS = 90
/** Default size limit of one file; pending confirmation by Thales. */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024

export const UPLOAD_TYPES = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const
export type UploadType = keyof typeof UPLOAD_TYPES

export class UploadError extends Error {
  constructor(
    message: string,
    readonly statusCode = 415,
  ) {
    super(message)
  }
}

const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04])

/**
 * Type from the extension, confirmed by the content: an XLSX is a ZIP container; a CSV is text
 * (no NUL byte in its first 8 KiB). The browser's content type is not trusted.
 */
export function detectUploadType(filename: string, data: Buffer): UploadType {
  const extension = filename.toLowerCase().split(".").pop()
  if (extension !== "csv" && extension !== "xlsx") {
    throw new UploadError("Only .csv and .xlsx files are accepted.")
  }
  if (data.length === 0) throw new UploadError("The file is empty.", 422)
  const valid =
    extension === "xlsx"
      ? data.subarray(0, 4).equals(ZIP_SIGNATURE)
      : !data.subarray(0, 8192).includes(0)
  if (!valid) throw new UploadError(`The file content is not a valid .${extension} file.`, 422)
  return extension
}

/** Base name without control characters, at most 255 characters. */
export function cleanFilename(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const base = (filename.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim()
  return base.slice(0, 255) || "arquivo"
}

/** Path inside the office's bucket: namespaced by client; the upload id keeps it unique. */
export function uploadPath(clientId: string, uploadId: string, type: UploadType) {
  return `${clientId}/${uploadId}.${type}`
}

export function retainUntil(from: Date): Date {
  return new Date(from.getTime() + UPLOAD_RETENTION_DAYS * 24 * 60 * 60 * 1000)
}

/**
 * Deletes, from the office's bucket, the files of the office's uploads whose `retain_until` has
 * passed and marks them `expired`, in the transaction of `withOffice` (run as the job role, which
 * may update the status).
 * The objects go first: if storage fails, the transaction rolls back and the next run retries.
 * Returns the number of uploads expired.
 */
export async function expireUploads(
  tx: OfficeTx,
  storage: UploadStorage,
  officeId: string,
  now = new Date(),
): Promise<number> {
  const due = await tx
    .select({ id: dashboardUploads.id, path: dashboardUploads.storagePath })
    .from(dashboardUploads)
    .where(
      and(
        lte(dashboardUploads.retainUntil, now),
        inArray(dashboardUploads.status, ["pending", "processed", "failed"]),
      ),
    )
    .for("update")
  if (due.length === 0) return 0
  const paths = due.map((row) => row.path)
  await storage.remove(officeBucket(officeId), paths)
  await tx
    .update(dashboardUploads)
    .set({ status: "expired" })
    .where(
      inArray(
        dashboardUploads.id,
        due.map((row) => row.id),
      ),
    )
  return due.length
}
