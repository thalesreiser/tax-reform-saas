import { readFile } from "node:fs/promises"
import { vi, type Mock } from "vitest"

type FetchMock = Mock<(request: Request) => Promise<Response>>

/** Reads a JSON file relative to this folder (recorded responses, the shared engine fixtures). */
export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8")) as unknown
}

export function jsonResponse(
  body: unknown,
  status = 200,
  contentType = "application/json",
): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": contentType } })
}

/** A fetch mock that answers every request with the responses given, in order. */
export function mockFetch(...responses: (Response | Error)[]): FetchMock {
  return vi.fn((_request: Request): Promise<Response> => {
    const next = responses.shift()
    if (!next) return Promise.reject(new Error("no more mocked responses"))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
}

// Requests held by `hangingFetch` until they are aborted. Node's `Request` follows the caller's
// signal through a weak reference, so a request nothing else holds (its pending promise is only
// reachable from its own abort listener) can be garbage-collected before the timeout fires; the
// abort then never arrives and the test hangs. The real fetch keeps the request alive while the
// call is in flight; this set does the same for the mock.
const pendingRequests = new Set<Request>()

/** A fetch that never answers, until the request is aborted (as the real fetch does). */
export function hangingFetch(): FetchMock {
  return vi.fn(
    (request: Request) =>
      new Promise<Response>((_resolve, reject) => {
        pendingRequests.add(request)
        request.signal.addEventListener(
          "abort",
          () => {
            pendingRequests.delete(request)
            reject(request.signal.reason as Error)
          },
          { once: true },
        )
      }),
  )
}

export function sentRequest(fetch: FetchMock, index = 0): Request {
  const request = fetch.mock.calls[index]?.[0]
  if (!request) throw new Error(`no request #${index}`)
  return request
}
