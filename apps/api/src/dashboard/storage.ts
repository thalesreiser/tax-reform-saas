/**
 * Where the raw files of the dashboard live (ADR 010): one private bucket per office, created
 * during the office's onboarding (docs/runbooks/painel-implantacao.md), never at sign-up.
 */
export interface UploadStorage {
  /** Stores `body` at `path` in `bucket`; fails if an object already exists there. */
  put(bucket: string, path: string, body: Buffer, contentType: string): Promise<void>
  /** Deletes the objects; paths that do not exist are ignored. */
  remove(bucket: string, paths: string[]): Promise<void>
}

/** Bucket of an office: deterministic, lowercase, 43 characters (Supabase allows up to 63). */
export function officeBucket(officeId: string): string {
  return `painel-${officeId.toLowerCase()}`
}

export class StorageError extends Error {
  readonly statusCode = 503
  constructor(message: string) {
    super(message)
  }
}

/** The office's bucket does not exist: the dashboard was not set up for it yet. */
export class BucketMissingError extends StorageError {
  constructor() {
    super("Painel não implantado para este escritório.")
  }
}

export interface SupabaseStorageOptions {
  /** Project URL, e.g. https://<ref>.supabase.co. */
  url: string | undefined
  /** Read at call time, so the key is never kept in config objects or logged. */
  serviceKey?: () => string | undefined
  fetch?: typeof fetch
}

/** Storage answers "Bucket not found" as HTTP 400 or 404 with `statusCode: "404"` in the body. */
async function isBucketMissing(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 404) return false
  const body = (await response.json().catch(() => ({}))) as { error?: unknown }
  return body.error === "Bucket not found"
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
    if (response.ok) return
    if (await isBucketMissing(response)) throw new BucketMissingError()
    // Status only: the response body may echo the request.
    throw new StorageError(`File storage answered ${response.status}.`)
  }

  return {
    put: (bucket, path, body, contentType) =>
      call(
        "POST",
        `object/${encodeURIComponent(bucket)}/${path}`,
        new Uint8Array(body),
        contentType,
      ),
    remove: async (bucket, paths) => {
      if (paths.length === 0) return
      const body = JSON.stringify({ prefixes: paths })
      await call("DELETE", `object/${encodeURIComponent(bucket)}`, body, "application/json")
    },
  }
}

/** In-memory storage for tests: only buckets passed to `createBucket` exist. */
export class MemoryStorage implements UploadStorage {
  readonly buckets = new Map<string, Map<string, { body: Buffer; contentType: string }>>()

  createBucket(bucket: string): void {
    if (!this.buckets.has(bucket)) this.buckets.set(bucket, new Map())
  }

  private bucket(bucket: string) {
    const objects = this.buckets.get(bucket)
    if (objects === undefined) throw new BucketMissingError()
    return objects
  }

  put(bucket: string, path: string, body: Buffer, contentType: string): Promise<void> {
    try {
      const objects = this.bucket(bucket)
      if (objects.has(path)) throw new StorageError("Object exists.")
      objects.set(path, { body, contentType })
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(error as Error)
    }
  }

  remove(bucket: string, paths: string[]): Promise<void> {
    try {
      const objects = this.bucket(bucket)
      for (const path of paths) objects.delete(path)
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(error as Error)
    }
  }
}
