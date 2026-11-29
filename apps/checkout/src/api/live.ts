import { makeZepayClient } from "@zepay/sdk"
import { Effect, Layer } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import { CheckoutGateway } from "./Gateway.ts"
import type { CheckoutGatewayShape } from "./Gateway.ts"

export interface LiveConfig {
  readonly baseUrl: string
}

const cardDetails = (card: CardPayload) =>
  card.holderName.length === 0
    ? { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc }
    : { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc, holderName: card.holderName }

/**
 * The page holds a checkout session and nothing else. The session id names one
 * payment, so the page reads, tokenizes and confirms through it. No secret key
 * and no publishable key ever reach the browser.
 */
export const liveGatewayLayer = (config: LiveConfig): Layer.Layer<CheckoutGateway> =>
  Layer.effect(
    CheckoutGateway,
    Effect.gen(function* () {
      const client = yield* makeZepayClient({ baseUrl: config.baseUrl })

      const gateway: CheckoutGatewayShape = {
        loadPayment: (session) => client.publicCheckoutSessions.get(session).pipe(Effect.map((view) => view.payment)),
        refreshPayment: (session) =>
          client.publicCheckoutSessions.get(session).pipe(Effect.map((view) => view.payment)),
        tokenizeCard: (session, card) =>
          client.publicCheckoutSessions
            .cardTokens(session, { card: cardDetails(card) })
            .pipe(Effect.map((response) => response.id)),
        confirmPayment: (session, method) =>
          client.publicCheckoutSessions.confirm(session, method === undefined ? {} : { paymentMethod: method })
      }

      return gateway
    })
  )
