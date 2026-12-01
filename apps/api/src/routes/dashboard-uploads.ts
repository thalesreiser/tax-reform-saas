import { randomUUID } from "node:crypto"
import fastifyMultipart from "@fastify/multipart"
import { desc, eq } from "drizzle-orm"
import type { FastifyError } from "fastify"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { recordAudit } from "../audit/events.js"
import { auditContext } from "../audit/request.js"
import { currentOffice } from "../auth/plugin.js"
import { StorageError, type UploadStorage, officeBucket } from "../dashboard/storage.js"
import {
  UPLOAD_MAX_BYTES,
  UPLOAD_TYPES,
  UploadError,
  cleanFilename,
  detectUploadType,
  retainUntil,
  uploadPath,
} from "../dashboard/uploads.js"
import { type Db, type OfficeTx, withOffice } from "../db/client.js"
import { DASHBOARD_UPLOAD_STATUSES, clients, dashboardUploads } from "../db/schema.js"
import { errorHandler, problem, problemSchema, sendProblem } from "../problem.js"
import type { Authenticate } from "./reference.js"

export interface DashboardUploadRoutesOptions {
  db: Db
  storage: UploadStorage
  authenticate: Authenticate[]
  /** Size limit of one file (default UPLOAD_MAX_BYTES). */
  maxBytes?: number
}

const idParams = z.object({ id: z.uuid() })
const authErrors = { 400: problemSchema, 401: problemSchema, 403: problemSchema }
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status })

/** The storage path is internal and never returned. */
export const dashboardUploadSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  originalFilename: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(DASHBOARD_UPLOAD_STATUSES),
  createdAt: z.iso.datetime(),
  retainUntil: z.iso.datetime(),
})

type Row = typeof dashboardUploads.$inferSelect
const toResponse = (row: Row) => ({
  id: row.id,
  clientId: row.clientId,
  originalFilename: row.originalFilename,
  sizeBytes: row.sizeBytes,
  status: row.status as (typeof DASHBOARD_UPLOAD_STATUSES)[number],
  createdAt: row.createdAt.toISOString(),
  retainUntil: row.retainUntil.toISOString(),
})

async function assertClient(tx: OfficeTx, clientId: string) {
  const [client] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId))
  if (client === undefined) throw httpError(404, "Client not found.")
}

/**
 * Raw files of a client's dashboard (PNL-02.2, ADR 010). One CSV or XLSX per request, multipart
 * field `file`; stored at `<client>/<upload>.<ext>` in the office's private bucket
 * (`painel-<office_id>`, created at onboarding; 503 until then) and deleted after 90 days
 * by the retention job (expire-uploads-cli). Owners and accountants have the same access, as for
 * the mapping. Each upload is audited as `client.dashboard_file_uploaded` (no file name).
 */
export const dashboardUploadRoutes: FastifyPluginAsyncZod<DashboardUploadRoutesOptions> = async (
  app,
  options,
) => {
  const { db, storage } = options
  const preHandler = options.authenticate
  await app.register(fastifyMultipart, {
    limits: { fileSize: options.maxBytes ?? UPLOAD_MAX_BYTES, files: 1, fields: 0, parts: 1 },
  })
  // Storage failures are 503 with their fixed message (no bucket name, path or provider detail);
  // the shared handler would turn any 5xx into a bare 500.
  app.setErrorHandler((error, request, reply) => {
    if (!(error instanceof StorageError)) return errorHandler(error as FastifyError, request, reply)
    request.log.warn({ storageError: error.message }, "dashboard upload storage unavailable")
    return sendProblem(reply, problem(request, 503, { detail: error.message }))
  })

  app.get(
    "/v1/clients/:id/dashboard-uploads",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Files uploaded for the client's dashboard, newest first (last 100)",
        params: idParams,
        response: {
          200: z.object({ items: z.array(dashboardUploadSchema) }),
          ...authErrors,
          404: problemSchema,
        },
      },
    },
    async (request) => {
      const rows = await withOffice(db, currentOffice(request).id, async (tx) => {
        await assertClient(tx, request.params.id)
        return tx
          .select()
          .from(dashboardUploads)
          .where(eq(dashboardUploads.clientId, request.params.id))
          .orderBy(desc(dashboardUploads.createdAt))
          .limit(100)
      })
      return { items: rows.map(toResponse) }
    },
  )

  app.post(
    "/v1/clients/:id/dashboard-uploads",
    {
      preHandler,
      schema: {
        tags: ["clients"],
        summary: "Upload a CSV or XLSX file (multipart field `file`) for the client's dashboard",
        consumes: ["multipart/form-data"],
        params: idParams,
        response: {
          201: dashboardUploadSchema,
          ...authErrors,
          404: problemSchema,
          413: problemSchema,
          415: problemSchema,
          422: problemSchema,
          503: problemSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.isMultipart()) throw new UploadError("Send the file as multipart/form-data.")
      const file = await request.file()
      if (file?.fieldname !== "file") throw httpError(400, "Send one file in the field `file`.")
      // Throws 413 (FST_REQ_FILE_TOO_LARGE) over the limit.
      const data = await file.toBuffer()
      const type = detectUploadType(file.filename, data)
      const office = currentOffice(request)
      const clientId = request.params.id
      const id = randomUUID()
      const path = uploadPath(clientId, id, type)
      const bucket = officeBucket(office.id)
      const now = new Date()

      const row = await withOffice(db, office.id, async (tx) => {
        await assertClient(tx, clientId)
        await storage.put(bucket, path, data, UPLOAD_TYPES[type])
        try {
          const [inserted] = await tx
            .insert(dashboardUploads)
            .values({
              id,
              officeId: office.id,
              clientId,
              storagePath: path,
              originalFilename: cleanFilename(file.filename),
              sizeBytes: data.length,
              uploadedBy: office.userId,
              createdAt: now,
              retainUntil: retainUntil(now),
            })
            .returning()
          await recordAudit(tx, {
            action: "client.dashboard_file_uploaded",
            resourceId: clientId,
            metadata: { uploadId: id, fileType: type, sizeBytes: data.length },
            ...auditContext(request),
          })
          if (inserted === undefined) throw new Error("Upload row was not inserted.")
          return inserted
        } catch (error) {
          // Best effort: no orphan object when the row is not written.
          await storage.remove(bucket, [path]).catch(() => undefined)
          throw error
        }
      })
      return reply.status(201).send(toResponse(row))
    },
  )
}
