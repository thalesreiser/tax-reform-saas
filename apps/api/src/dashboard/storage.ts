/** Where the raw files of the dashboard live (ADR 010): a private object store. */
export interface UploadStorage {
  /** Stores `body` at `path`; fails if an object already exists there. */
  put(path: string, body: Buffer, contentType: string): Promise<void>
  /** Deletes the objects; paths that do not exist are ignored. */
  remove(paths: string[]): Promise<void>
}

export class StorageError extends Error {
  readonly statusCode = 503
  constructor(message: string) {
    super(message)
  }
}

export interface SupabaseStorageOptions {
  /** Project URL, e.g. https://<ref>.supabase.co. */
  url: string | undefined
  bucket: string
  /** Read at call time, so the key is never kept in config objects or logged. */
  serviceKey?: () => string | undefined
  fetch?: typeof fetch
}

/** Supabase Storage over its REST API, with the service key (server side only). */
export function supabaseStorage(options: SupabaseStorageOptions): UploadStorage {
  const doFetch = options.fetch ?? fetch
  const readKey = options.serviceKey ?? (() => process.env.SUPABASE_SERVICE_ROLE_KEY)

  type Body = string | Uint8Array<ArrayBuffer>
  async function call(method: string, path: string, body: Body, contentType: string) {
    const key = readKey()
    if (options.url === undefined || key === undefined || key === "") {
      throw new StorageError("File storage is not configured.")
    }
    const response = await doFetch(new URL(`/storage/v1/${path}`, options.url), {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        apikey: key,
        "content-type": contentType,
        "x-upsert": "false",
      },
      body,
    })
    // Status only: the response body may echo the request.
    if (!response.ok) throw new StorageError(`File storage answered ${response.status}.`)
  }

  const bucket = encodeURIComponent(options.bucket)
  return {
    put: (path, body, contentType) =>
      call("POST", `object/${bucket}/${path}`, new Uint8Array(body), contentType),
    remove: async (paths) => {
      if (paths.length === 0) return
      const body = JSON.stringify({ prefixes: paths })
      await call("DELETE", `object/${bucket}`, body, "application/json")
    },
  }
}

/** In-memory storage for tests. */
export class MemoryStorage implements UploadStorage {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>()

  put(path: string, body: Buffer, contentType: string): Promise<void> {
    if (this.objects.has(path)) return Promise.reject(new StorageError("Object exists."))
    this.objects.set(path, { body, contentType })
    return Promise.resolve()
  }

  remove(paths: string[]): Promise<void> {
    for (const path of paths) this.objects.delete(path)
    return Promise.resolve()
  }
}
