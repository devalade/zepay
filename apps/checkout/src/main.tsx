import { CheckoutSessionId, CurrencyCode, ProductId } from "@zepay/domain"
import { tellScreen } from "@zepay/kit/parts/tell-screen"
import { watchErrors } from "@zepay/kit/parts/watch-errors"
import { Option, Schema } from "effect"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { Gateway } from "#data/gateway.ts"
import { liveGateway } from "#data/gateway.ts"
import { BadPaymentLink } from "#domain/failure.ts"
import { CheckoutPage } from "#pages/CheckoutPage.tsx"
import { PaymentPage } from "#pages/PaymentPage.tsx"
import { SubscriberPage } from "#pages/SubscriberPage.tsx"
import { DeadEnd } from "#parts/loading.tsx"
import "./styles.css"

watchErrors("checkout")

const query = new URLSearchParams(window.location.search)
const now = new Date()
const today = { year: now.getFullYear(), month: now.getMonth() + 1 }

const openGateway = async (): Promise<Gateway> =>
  import.meta.env.DEV && import.meta.env.VITE_CHECKOUT_FIXTURE === "1"
    ? (await import("../test/fixture.ts")).fixtureGateway(query)
    : await liveGateway(import.meta.env.VITE_ZEPAY_BASE_URL ?? window.location.origin)

const read = <A,>(schema: Schema.ConstraintDecoder<A>, value: string | null): A | undefined => Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value))

const screenAt = (path: string): string => {
  if (path.startsWith("/s/")) {
    return "/s/$token"
  }
  return path.startsWith("/p/") ? "/p/$id" : "/checkout"
}

const pageAt = (gateway: Gateway, path: string) => {
  const token = /^\/s\/([^/]+)$/u.exec(path)?.[1]
  if (token !== undefined) {
    return <SubscriberPage gateway={gateway} token={token} />
  }
  const product = /^\/p\/([^/]+)/u.exec(path)?.[1]
  if (product === undefined) {
    return <CheckoutPage gateway={gateway} session={read(CheckoutSessionId, query.get("session"))} today={today} />
  }
  const id = read(ProductId, product)
  return id === undefined ? (
    <DeadEnd failure={new BadPaymentLink()} />
  ) : (
    <PaymentPage gateway={gateway} product={id} currency={read(CurrencyCode, query.get("currency"))} checkout={query.get("checkout") ?? undefined} today={today} />
  )
}

const root = document.getElementById("root")

if (root !== null) {
  tellScreen("checkout", screenAt(window.location.pathname))
  createRoot(root).render(<StrictMode>{pageAt(await openGateway(), window.location.pathname.replace(/\/+$/u, ""))}</StrictMode>)
}
