import type { HttpServerRequest } from "effect/http"

/**
 * `HttpServerRequest.url` is the path without the host, so the public origin
 * comes from the request's own host header. Without one, callers fall back to
 * a relative link and prepend their own origin.
 */
export const originOf = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const host = request.headers.host
  if (host === undefined || host === "") {
    return undefined
  }
  const protocol = request.headers["x-forwarded-proto"] ?? "https"
  return `${protocol}://${host}`
}

export const absoluteUrl = (origin: string | undefined, path: string): string =>
  origin === undefined ? path : `${origin}${path}`
