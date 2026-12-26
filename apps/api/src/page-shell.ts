import { sessionCookieName } from "@zepay/api-spec"

/**
 * Page shells for `/`, `/p/:productId` and `/s/:token`.
 *
 * `/` is the landing page for a visitor and the console for a seller. A browser
 * that holds a session cookie gets the console, which asks for a sign-in itself
 * when the session has ended.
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

/** What `/` is asked for when it is not the landing page: the demo, a dead sign-in link, a tab signed in with a key. */
const consoleQuestions = ["mock", "link", "console"]

const hasSessionCookie = (request: Request): boolean =>
  (request.headers.get("cookie") ?? "").split(";").some((pair) => pair.trim().startsWith(`${sessionCookieName}=`))

const frontDoor = (request: Request, { searchParams }: URL): "/" | "/landing" =>
  hasSessionCookie(request) || consoleQuestions.some((name) => searchParams.has(name)) ? "/" : "/landing"

const shellPath = (request: Request, url: URL): string | undefined => {
  const { pathname } = url
  if (pathname === "/") {
    return frontDoor(request, url)
  }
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

const pageAt = async (shellUrl: URL, assets: AssetFetcher): Promise<Response> => {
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

/** The same address answers two pages, so nothing may keep one and show it to the other visitor. */
const perVisitor = (response: Response): Response => {
  const headers = new Headers(response.headers)
  headers.set("cache-control", "private, no-cache")
  headers.set("vary", "Cookie")
  headers.delete("etag")
  return new Response(response.body, { status: response.status, headers })
}

export const deliverPageShell = async (
  request: Request,
  assets: AssetFetcher | undefined
): Promise<Response | undefined> => {
  if (assets === undefined || (request.method !== "GET" && request.method !== "HEAD")) {
    return undefined
  }
  const url = new URL(request.url)
  const shell = shellPath(request, url)
  if (shell === undefined) {
    return undefined
  }
  const page = await pageAt(new URL(shell, url), assets)
  return url.pathname === "/" ? perVisitor(page) : page
}
