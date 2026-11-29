import type { Layer } from "effect"
import { layerHttp } from "./Zepay.ts"
import type { Zepay } from "./Zepay.ts"
import { layerMock } from "./Mock.ts"

export interface DataSource {
  readonly label: string
  readonly layer: Layer.Layer<Zepay>
}

const hasWindow = (): boolean => typeof window !== "undefined"

// The dev flag: `?mock=1`, `VITE_ZEPAY_MOCK=1`, or no key configured at all.
// The console never guesses a base URL, so a missing key shows mock data with
// the label saying so rather than calling production.
const select = (): DataSource => {
  const wantsMock =
    (hasWindow() && new URLSearchParams(window.location.search).has("mock")) ||
    import.meta.env.VITE_ZEPAY_MOCK === "1"
  const baseUrl = import.meta.env.VITE_ZEPAY_BASE_URL
  const apiKey = import.meta.env.VITE_ZEPAY_API_KEY

  if (wantsMock || baseUrl === undefined || apiKey === undefined || baseUrl === "" || apiKey === "") {
    return { label: "Mock data · no API key configured", layer: layerMock }
  }

  return {
    label: `Live · ${new URL(baseUrl).host}`,
    layer: layerHttp({ baseUrl, apiKey })
  }
}

export const dataSource = select()
