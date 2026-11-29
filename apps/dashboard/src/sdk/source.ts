import type { Layer } from "effect"
import { secretKeyPrefixes } from "#auth/key"
import { layerHttp } from "./Zepay.ts"
import type { Zepay } from "./Zepay.ts"
import { layerMock } from "./Mock.ts"

export interface DataSource {
  readonly label: string
  readonly merchant: string
  readonly mode: "test" | "live"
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

export const demoSource = (): DataSource => ({
  label: "Demo data · no API key",
  merchant: "Ogunlesi & Sons Trading Company",
  mode: "test",
  layer: layerMock
})

const liveMerchant = (baseUrl: string): string => `Merchant · ${hostOf(baseUrl)}`

export const liveSource = (baseUrl: string, apiKey: string): DataSource => ({
  label: `Live · ${hostOf(baseUrl)}`,
  merchant: liveMerchant(baseUrl),
  mode: secretKeyPrefixes[1] !== undefined && apiKey.startsWith(secretKeyPrefixes[1]) ? "live" : "test",
  layer: layerHttp({ baseUrl, apiKey })
})
