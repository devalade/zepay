/**
 * Page shells for `/p/:productId` and `/s/:token`.
 *
 * The assets runtime has no per-prefix fallback, so the Worker hands it the
 * directory that holds the shell for the prefix. Asking for the file directly
 * (`/p/index.html`) makes Cloudflare's auto-trailing-slash handling answer 307
 * to `/p/`; because `/p/*` runs the Worker first, that redirect came straight
 * back here and the browser looped. The directory path is served as 200, and a
 * redirect the binding still answers is followed inside the Worker, so this
 * route never replies with a 3xx and the browser URL stays what the shopper
 * typed.
 */

export interface AssetFetcher {
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

const shellPath = (pathname: string): string | undefined => {
  if (pathname.startsWith("/s/")) {
    return "/s/"
  }
  if (pathname.startsWith("/p/")) {
    return "/p/"
  }
  return undefined
}

const isRedirect = (response: Response): boolean => response.status >= 300 && response.status < 400

const locationOf = (response: Response, base: URL): URL | undefined => {
  const location = response.headers.get("location")
  return location === null ? undefined : new URL(location, base)
}

const shellRequest = (url: URL): Request =>
  new Request(url, { method: "GET", headers: { accept: "text/html" }, redirect: "manual" })

const asOk = (response: Response): Response =>
  response.status === 200
    ? response
    : new Response(response.body, { status: 200, statusText: "OK", headers: response.headers })

const shellUnavailable = (): Response =>
  new Response("This page is unavailable right now. Try again.", {
    status: 502,
    headers: { "content-type": "text/plain; charset=utf-8" }
  })

export const deliverPageShell = async (
  request: Request,
  assets: AssetFetcher | undefined
): Promise<Response | undefined> => {
  if (assets === undefined || request.method !== "GET") {
    return undefined
  }
  const url = new URL(request.url)
  const shell = shellPath(url.pathname)
  if (shell === undefined) {
    return undefined
  }
  const shellUrl = new URL(shell, url)
  const served = await assets.fetch(shellRequest(shellUrl))
  if (!isRedirect(served)) {
    return served
  }
  const target = locationOf(served, shellUrl)
  if (target === undefined) {
    return shellUnavailable()
  }
  const followed = await assets.fetch(shellRequest(target))
  return isRedirect(followed) ? shellUnavailable() : asOk(followed)
}
