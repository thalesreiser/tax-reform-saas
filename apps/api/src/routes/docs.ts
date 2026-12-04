import type { FastifyPluginAsync } from "fastify"

/** Pinned reference UI, loaded by the browser from the CDN; the API serves only this page. */
export const SCALAR_URL = "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.25.0"

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tax reform API reference</title>
  </head>
  <body>
    <script id="api-reference" data-url="/openapi.json"></script>
    <script src="${SCALAR_URL}"></script>
  </body>
</html>
`

/** GET /docs: public reference of the API, rendered from /openapi.json (BE-03.6). */
export const docsRoutes: FastifyPluginAsync = (app) => {
  app.get("/docs", { schema: { hide: true } }, (_request, reply) =>
    reply.type("text/html; charset=utf-8").send(page),
  )
  return Promise.resolve()
}
