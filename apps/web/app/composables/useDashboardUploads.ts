import type { ArquivoPainel } from "~/utils/painel/arquivos"

/**
 * `/v1/clients/:id/dashboard-uploads` with the session cookie. The upload uses XMLHttpRequest
 * because fetch reports no upload progress; failures reject with `{ response: { status } }`,
 * like $fetch, so `errorStatus` reads them.
 */
export function useDashboardUploads() {
  const { apiUrl } = useRuntimeConfig().public
  const path = (id: string) => `/v1/clients/${encodeURIComponent(id)}/dashboard-uploads`
  const api = $fetch.create({
    baseURL: apiUrl,
    credentials: "include",
    retry: 0,
    headers: import.meta.server ? useRequestHeaders(["cookie"]) : {},
  })
  return {
    list: (id: string) => api<{ items: ArquivoPainel[] }>(path(id)),
    upload: (id: string, file: File, onProgress: (pct: number) => void) =>
      new Promise<ArquivoPainel>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open("POST", new URL(path(id), apiUrl).toString())
        xhr.withCredentials = true
        xhr.responseType = "json"
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
        }
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(xhr.response as ArquivoPainel)
            return
          }
          const status = xhr.status
          reject(Object.assign(new Error("upload failed"), { response: { status } }))
        }
        xhr.onerror = () => {
          reject(new Error("network error"))
        }
        const body = new FormData()
        body.append("file", file)
        xhr.send(body)
      }),
  }
}
