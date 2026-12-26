import type { CheckoutSessionView, PublicCheckout, PublicCheckoutRequest, PublicQuote, SubscriberView } from "@zepay/api-spec"
import type { CheckoutSessionId, CurrencyCode, PaymentIntent, PaymentMethod, ProductId, TokenId } from "@zepay/domain"
import { makeZepayClient, RequestFailed } from "@zepay/sdk/effect"
import type { ZepayClient, ZepayFailure } from "@zepay/sdk/effect"
import { Effect } from "effect"
import type { Result } from "effect"
import type { CardPayload } from "#domain/card.ts"

/** An answer, or why there is none. It never rejects. */
export type Answer<A> = Promise<Result.Result<A, ZepayFailure>>

export interface QuoteQuery {
  readonly currency?: CurrencyCode
  /** Made by the seller's app for one of its users. */
  readonly checkout?: string
}

/**
 * Every call the page makes. None needs a key: a session, a product or a subscriber's link names the one
 * thing this shopper may read and pay.
 */
export interface Gateway {
  readonly quote: (product: ProductId, query: QuoteQuery) => Answer<PublicQuote>
  readonly open: (product: ProductId, request: PublicCheckoutRequest) => Answer<PublicCheckout>
  readonly session: (session: CheckoutSessionId) => Answer<CheckoutSessionView>
  readonly keepCard: (session: CheckoutSessionId, card: CardPayload) => Answer<{ readonly id: TokenId }>
  readonly confirm: (session: CheckoutSessionId, method: PaymentMethod) => Answer<PaymentIntent>
  readonly subscription: (token: string) => Answer<SubscriberView>
  readonly cancelSubscription: (token: string) => Answer<SubscriberView>
  readonly renew: (token: string, requestKey: string) => Answer<PublicCheckout>
  /** Leaves this page for another one. */
  readonly go: (address: string) => void
}

const answer = <A>(call: Effect.Effect<A, ZepayFailure>): Answer<A> =>
  Effect.runPromise(
    call.pipe(
      Effect.catchDefect(() => Effect.fail(new RequestFailed({ reason: "decode", message: "The answer could not be read." }))),
      Effect.result
    )
  )

const gatewayOf = (client: ZepayClient): Gateway => ({
  quote: (product, query) => answer(client.publicProducts.quote(product, query)),
  open: (product, request) => answer(client.publicProducts.pay(product, request)),
  session: (session) => answer(client.publicCheckoutSessions.get(session)),
  keepCard: (session, card) => answer(client.publicCheckoutSessions.cardTokens(session, { card })),
  confirm: (session, paymentMethod) => answer(client.publicCheckoutSessions.confirm(session, { paymentMethod })),
  subscription: (token) => answer(client.publicSubscriptions.get(token)),
  cancelSubscription: (token) => answer(client.publicSubscriptions.cancel(token)),
  renew: (token, requestKey) => answer(client.publicSubscriptions.renewal(token, { requestKey })),
  go: (address) => window.location.assign(address)
})

export const liveGateway = async (baseUrl: string): Promise<Gateway> => gatewayOf(await Effect.runPromise(makeZepayClient({ baseUrl })))
