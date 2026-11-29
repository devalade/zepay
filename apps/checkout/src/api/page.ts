import { makeZepayClient } from "@zepay/sdk"
import { Effect, Layer } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import { PaymentPageGateway } from "./PageGateway.ts"
import type { PaymentPageGatewayShape } from "./PageGateway.ts"

export interface PageLiveConfig {
  readonly baseUrl: string
}

const cardDetails = (card: CardPayload) =>
  card.holderName.length === 0
    ? { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc }
    : {
        number: card.number,
        expMonth: card.expMonth,
        expYear: card.expYear,
        cvc: card.cvc,
        holderName: card.holderName
      }

/**
 * The payment page reads a public quote, opens a session for the picked
 * price, and pays through that session. It needs no key: neither call exposes
 * anything a buyer of the product may not see.
 */
export const pageGatewayLayer = (config: PageLiveConfig): Layer.Layer<PaymentPageGateway> =>
  Layer.effect(
    PaymentPageGateway,
    Effect.gen(function* () {
      const client = yield* makeZepayClient({ baseUrl: config.baseUrl })
      const gateway: PaymentPageGatewayShape = {
        loadQuote: (productId, currency) =>
          client.publicProducts.quote(productId, currency === undefined ? {} : { currency }),
        openSession: (productId, request) => client.publicProducts.pay(productId, request),
        loadSession: (session) => client.publicCheckoutSessions.get(session),
        tokenizeCard: (session, card) =>
          client.publicCheckoutSessions
            .cardTokens(session, { card: cardDetails(card) })
            .pipe(Effect.map((response) => response.id)),
        confirmPayment: (session, method) =>
          client.publicCheckoutSessions.confirm(session, { paymentMethod: method }),
        loadSubscription: (token) => client.publicSubscriptions.get(token),
        cancelSubscription: (token) => client.publicSubscriptions.cancel(token),
        startRenewal: (token, requestKey) =>
          client.publicSubscriptions.renewal(token, { requestKey })
      }
      return gateway
    })
  )
