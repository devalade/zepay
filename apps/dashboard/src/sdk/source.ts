import type { MerchantProfile } from "@zepay/api-spec"
import type { Layer } from "effect"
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

// A live session takes its name and mode from the API's answer for the key, so
// the greeting, the avatar initials and the Test/Live badge never come from the
// host or the key's own prefix.
export const liveSource = (baseUrl: string, apiKey: string, profile: MerchantProfile): DataSource => ({
  label: `Live · ${hostOf(baseUrl)}`,
  merchant: profile.name,
  mode: profile.mode,
  layer: layerHttp({ baseUrl, apiKey })
})
