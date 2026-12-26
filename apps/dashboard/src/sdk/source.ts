import type { MerchantProfile } from "@zepay/api-spec"
import type { Layer } from "effect"
import { layerHttp } from "./Zepay.ts"
import type { Zepay } from "./Zepay.ts"
import { layerMock, mockMerchant } from "./Mock.ts"

export interface DataSource {
  readonly label: string
  readonly merchant: string
  readonly merchantId: string
  readonly country: string
  readonly keyHint: string
  readonly mode: "test" | "live"
  readonly emailSession: boolean
  readonly layer: Layer.Layer<Zepay>
}

// The console is served from the API host, so a relative base URL is the
// deployed case. `VITE_ZEPAY_BASE_URL` exists for a dev server on another port.
export const baseUrlOf = (configured: string | undefined): string =>
  configured === undefined || configured.trim() === "" ? window.location.origin : configured.trim()

const hostOf = (baseUrl: string): string => (URL.canParse(baseUrl) ? new URL(baseUrl).host : baseUrl)

// Demo data is explicit: `?mock=1` in the URL, or VITE_ZEPAY_MOCK=1 at build
// time. A missing key is never a reason to fall into mock mode.
export const demoRequested = (search: URLSearchParams, configured: string | undefined): boolean =>
  search.has("mock") || configured === "1"

// The router writes addresses without the parameters it does not declare, so a
// demo asked for by the address puts `mock=1` back on each one. `url` is a
// path with an optional search and hash.
export const withMock = (url: string): string => {
  const hashAt = url.indexOf("#")
  const end = hashAt === -1 ? url.length : hashAt
  const address = url.slice(0, end)
  const queryAt = address.indexOf("?")
  const query = queryAt === -1 ? "" : address.slice(queryAt + 1)
  if (new URLSearchParams(query).has("mock")) {
    return url
  }
  const separator = queryAt === -1 ? "?" : query === "" ? "" : "&"
  return `${address}${separator}mock=1${url.slice(end)}`
}

export const demoSource = (): DataSource => ({
  label: "Demo data · no API key",
  merchant: "Ogunlesi & Sons Trading Company",
  merchantId: mockMerchant.id,
  country: mockMerchant.country,
  keyHint: "Demo data",
  mode: "test",
  emailSession: false,
  layer: layerMock
})

// A live session takes its name and mode from the API's answer for the key, so
// the greeting, the avatar initials and the Test/Live badge never come from the
// host or the key's own prefix. Without a key, the browser's session cookie is
// the credential and every call carries it.
export const liveSource = (
  baseUrl: string,
  apiKey: string | undefined,
  profile: MerchantProfile,
  keyHint: string
): DataSource => ({
  label: `Live · ${hostOf(baseUrl)}`,
  merchant: profile.name,
  merchantId: profile.id,
  country: profile.country,
  keyHint,
  mode: profile.mode,
  emailSession: apiKey === undefined,
  layer:
    apiKey === undefined
      ? layerHttp({ baseUrl, credentials: "include" })
      : layerHttp({ baseUrl, apiKey })
})
