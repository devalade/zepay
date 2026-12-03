import { BrowserHost } from "@effect/ui/html"
import { CurrencyCode, ProductId } from "@zepay/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { checkoutComponent } from "./Checkout.ts"
import type { CheckoutGateway } from "./api/Gateway.ts"
import { liveGatewayLayer } from "./api/live.ts"
import { pageGatewayLayer } from "./api/page.ts"
import type { PaymentPageGateway } from "./api/PageGateway.ts"
import { paymentPageComponent } from "./PaymentPage.ts"
import { PaymentResultNoDeps } from "./PaymentResult.ts"
import { subscriptionStatusComponent } from "./SubscriptionStatus.ts"
import "@phosphor-icons/web/regular"
import "@zepay/ui/tokens.css"
import "./styles.css"

const params = new URLSearchParams(window.location.search)
const now = new Date()
const baseUrl = import.meta.env.VITE_ZEPAY_BASE_URL ?? window.location.origin
const root = document.getElementById("app")

const path = window.location.pathname.replace(/\/+$/u, "")
const subscriberMatch = /^\/s\/([^/]+)$/u.exec(path)
const pageMatch = /^\/p\/([^/]+)(?:\/(success|failure))?$/u.exec(path)
const productParam = pageMatch?.[1] ?? params.get("product")
const decodedProduct = Schema.decodeUnknownOption(ProductId)(productParam ?? "")
const decodedCurrency = Schema.decodeUnknownOption(CurrencyCode)(params.get("currency") ?? "")

const mountCheckout = async (): Promise<void> => {
  const live = liveGatewayLayer({ baseUrl })
  const gateway: Layer.Layer<CheckoutGateway> =
    import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1"
      ? (await import("../test/fixture.ts")).fixtureGatewayLayer(params)
      : live
  if (root !== null) {
    Layer.launch(
      BrowserHost.mount(
        checkoutComponent(gateway),
        {
          sessionId: params.get("session") ?? "",
          returned: params.get("returned") === "1",
          today: { year: now.getFullYear(), month: now.getMonth() + 1 }
        },
        root
      )
    ).pipe(Effect.runFork)
  }
}

let fixturePageGateway: Layer.Layer<PaymentPageGateway> | undefined
if (import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1") {
  fixturePageGateway = (await import("../test/fixture.ts")).fixturePageGatewayLayer(params)
}

const mountPaymentPage = (): void => {
  if (root === null || Option.isNone(decodedProduct)) {
    return
  }
  const outcome =
    pageMatch?.[2] === "success" ? "success" : pageMatch?.[2] === "failure" ? "failure" : undefined
  if (outcome !== undefined) {
    Layer.launch(
      BrowserHost.mount(PaymentResultNoDeps, { productId: decodedProduct.value, outcome }, root)
    ).pipe(Effect.runFork)
    return
  }
  const gateway =
    import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1" && fixturePageGateway !== undefined
      ? fixturePageGateway
      : pageGatewayLayer({ baseUrl })
  Layer.launch(
    BrowserHost.mount(
      paymentPageComponent(gateway),
      { productId: decodedProduct.value, currency: decodedCurrency, today: { year: now.getFullYear(), month: now.getMonth() + 1 } },
      root
    )
  ).pipe(Effect.runFork)
}

const mountSubscriber = (token: string): void => {
  if (root === null) {
    return
  }
  const gateway =
    import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1" && fixturePageGateway !== undefined
      ? fixturePageGateway
      : pageGatewayLayer({ baseUrl })
  Layer.launch(
    BrowserHost.mount(subscriptionStatusComponent(gateway), { token }, root)
  ).pipe(Effect.runFork)
}

if (subscriberMatch?.[1] !== undefined) {
  mountSubscriber(subscriberMatch[1])
} else if (productParam !== null) {
  mountPaymentPage()
} else {
  await mountCheckout()
}
