import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { checkoutComponent } from "./Checkout.ts"
import type { CheckoutGateway } from "./api/Gateway.ts"
import { liveGatewayLayer } from "./api/live.ts"
import "./styles.css"

const params = new URLSearchParams(window.location.search)
const now = new Date()

// The page is opened with a checkout session the merchant minted server-side
// with its secret key. The session id is the only credential in the URL, and
// the publishable key only mints vault tokens.
const props = {
  sessionId: params.get("session") ?? "",
  returned: params.get("returned") === "1",
  today: { year: now.getFullYear(), month: now.getMonth() + 1 }
}

const live = liveGatewayLayer({
  baseUrl: import.meta.env.VITE_ZEPAY_BASE_URL ?? window.location.origin,
  publishableKey: import.meta.env.VITE_ZEPAY_PUBLISHABLE_KEY ?? ""
})

const gateway: Layer.Layer<CheckoutGateway> =
  import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1"
    ? (await import("../test/fixture.ts")).fixtureGatewayLayer(params)
    : live

const root = document.getElementById("app")
if (root !== null) {
  Layer.launch(BrowserHost.mount(checkoutComponent(gateway), props, root)).pipe(Effect.runFork)
}
