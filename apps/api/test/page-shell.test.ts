import { describe, expect, it } from "vitest"
import type { AssetFetcher } from "../src/page-shell.ts"
import { deliverPageShell } from "../src/page-shell.ts"

const shell = "<!doctype html><title>Pay the seller</title>"

const pathOf = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return new URL(input).pathname
  }
  return new URL("url" in input ? input.url : input.href).pathname
}

/**
 * Production's assets binding answers `/p/index.html` with a 307 to `/p/`
 * (auto-trailing-slash) and serves the shell from the directory path. Asking
 * for the file again is what made the Worker and the browser loop, so this stub
 * keeps that behaviour in the suite.
 */
const productionAssets = () => {
  const requested: Array<string> = []
  return {
    requested,
    assets: {
      fetch: async (input: RequestInfo | URL) => {
        const pathname = pathOf(input)
        requested.push(pathname)
        if (pathname === "/p/index.html" || pathname === "/s/index.html") {
          return new Response(null, { status: 307, headers: { location: pathname.slice(0, -"index.html".length) } })
        }
        if (pathname === "/p/" || pathname === "/s/") {
          return new Response(shell, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })
        }
        return new Response("not found", { status: 404 })
      }
    }
  }
}

describe("page shells", () => {
  it("serves GET /p/<productId> as the shell instead of the assets redirect", async () => {
    const { assets, requested } = productionAssets()
    const response = await deliverPageShell(new Request("https://zepay.test/p/prod_x"), assets)

    expect(response).toBeDefined()
    expect(response?.status).toBe(200)
    expect(response?.headers.get("location")).toBeNull()
    expect(response?.headers.get("content-type")).toContain("text/html")
    expect(await response?.text()).toBe(shell)
    expect(requested).toEqual(["/p/"])
  })

  it("serves GET /s/<token> as the shell instead of the assets redirect", async () => {
    const { assets, requested } = productionAssets()
    const response = await deliverPageShell(new Request("https://zepay.test/s/sub_abc"), assets)

    expect(response).toBeDefined()
    expect(response?.status).toBe(200)
    expect(response?.headers.get("location")).toBeNull()
    expect(await response?.text()).toBe(shell)
    expect(requested).toEqual(["/s/"])
  })

  it("follows one internal redirect and answers with the body at 200", async () => {
    const assets: AssetFetcher = {
      fetch: async (input) => {
        const pathname = pathOf(input)
        if (pathname === "/p/") {
          return new Response(null, { status: 307, headers: { location: "/checkout/index.html" } })
        }
        if (pathname === "/checkout/index.html") {
          return new Response(shell, { status: 200, headers: { "content-type": "text/html" } })
        }
        return new Response("not found", { status: 404 })
      }
    }
    const response = await deliverPageShell(new Request("https://zepay.test/p/prod_x"), assets)

    expect(response).toBeDefined()
    expect(response?.status).toBe(200)
    expect(response?.headers.get("location")).toBeNull()
    expect(await response?.text()).toBe(shell)
  })

  it("never answers a redirect when the assets binding keeps redirecting", async () => {
    const assets: AssetFetcher = {
      fetch: async () => new Response(null, { status: 307, headers: { location: "/p/" } })
    }
    const response = await deliverPageShell(new Request("https://zepay.test/p/prod_x"), assets)

    expect(response).toBeDefined()
    expect(response?.status).toBe(502)
  })

  it("leaves every other path to the API", async () => {
    const { assets, requested } = productionAssets()

    expect(await deliverPageShell(new Request("https://zepay.test/v1/merchant"), assets)).toBeUndefined()
    expect(await deliverPageShell(new Request("https://zepay.test/health"), assets)).toBeUndefined()
    expect(await deliverPageShell(new Request("https://zepay.test/p/prod_x", { method: "POST" }), assets)).toBeUndefined()
    expect(await deliverPageShell(new Request("https://zepay.test/p/prod_x"), undefined)).toBeUndefined()
    expect(requested).toEqual([])
  })
})
