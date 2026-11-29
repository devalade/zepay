import { makeZepayClient } from "@zepay/sdk"
import { Effect, Layer } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import { CheckoutNotConfigured } from "../domain/Failure.ts"
import { CheckoutGateway } from "./Gateway.ts"
import type { CheckoutGatewayShape } from "./Gateway.ts"

export interface LiveConfig {
  readonly baseUrl: string
  readonly publishableKey: string
}

const cardDetails = (card: CardPayload) =>
  card.holderName.length === 0
    ? { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc }
    : { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc, holderName: card.holderName }

export const publishableKeyProblem = (key: string): string | undefined => {
  if (key.trim() === "") {
    return "This checkout was built without a publishable key, so it cannot send card details to the vault."
  }
  return key.trim().startsWith("pk_")
    ? undefined
    : "This checkout was built with a key that is not publishable. Only a pk_ key may reach the browser, so the card form is disabled."
}

/**
 * The page holds a publishable key and a checkout session, and nothing else.
 * The key only mints vault tokens; every read and confirmation goes through the
 * session, which the merchant minted with its secret key server-side.
 */
export const liveGatewayLayer = (config: LiveConfig): Layer.Layer<CheckoutGateway> =>
  Layer.effect(
    CheckoutGateway,
    Effect.gen(function* () {
      const problem = publishableKeyProblem(config.publishableKey)
      if (problem !== undefined) {
        const refused = Effect.fail(new CheckoutNotConfigured({ detail: problem }))
        const gateway: CheckoutGatewayShape = {
          loadPayment: () => refused,
          refreshPayment: () => refused,
          tokenizeCard: () => refused,
          confirmPayment: () => refused
        }
        return gateway
      }

      const client = yield* makeZepayClient({ baseUrl: config.baseUrl, apiKey: config.publishableKey.trim() })

      const gateway: CheckoutGatewayShape = {
        loadPayment: (session) => client.checkoutSessions.get(session).pipe(Effect.map((view) => view.payment)),
        refreshPayment: (session) => client.checkoutSessions.get(session).pipe(Effect.map((view) => view.payment)),
        tokenizeCard: (card) =>
          client.tokens.create({ card: cardDetails(card) }).pipe(Effect.map((response) => response.id)),
        confirmPayment: (session, method) =>
          client.checkoutSessions.confirm(session, method === undefined ? {} : { paymentMethod: method })
      }

      return gateway
    })
  )
