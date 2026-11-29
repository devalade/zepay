import type { PaymentId, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { makeZepayClient } from "@zepay/sdk"
import { Effect, Equal, Layer } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import { MethodNotAttachable } from "../domain/Failure.ts"
import type { CheckoutFailure } from "../domain/Failure.ts"
import { CheckoutGateway } from "./Gateway.ts"
import type { CheckoutGatewayShape } from "./Gateway.ts"

export interface LiveConfig {
  readonly baseUrl: string
  readonly merchantKey: string
  readonly publishableKey: string
}

const cardDetails = (card: CardPayload) =>
  card.holderName.length === 0
    ? { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc }
    : { number: card.number, expMonth: card.expMonth, expYear: card.expYear, cvc: card.cvc, holderName: card.holderName }

// Only /v1/tokens accepts a publishable key, so the vault gets its own client
// and the payment routes keep the merchant key.
export const liveGatewayLayer = (config: LiveConfig): Layer.Layer<CheckoutGateway> =>
  Layer.effect(
    CheckoutGateway,
    Effect.gen(function* () {
      const merchant = yield* makeZepayClient({ baseUrl: config.baseUrl, apiKey: config.merchantKey })
      const vault = yield* makeZepayClient({ baseUrl: config.baseUrl, apiKey: config.publishableKey })

      const confirm = (id: PaymentId, method: PaymentMethod): Effect.Effect<PaymentIntent, CheckoutFailure> =>
        merchant.payments.get(id).pipe(
          Effect.flatMap((intent): Effect.Effect<PaymentIntent, CheckoutFailure> =>
            intent.paymentMethod !== undefined && Equal.equals(intent.paymentMethod, method)
              ? merchant.payments.confirm(id)
              : Effect.fail(new MethodNotAttachable({ paymentId: id }))
          )
        )

      const gateway: CheckoutGatewayShape = {
        loadPayment: (id) => merchant.payments.get(id),
        refreshPayment: (id) => merchant.payments.get(id),
        tokenizeCard: (card) =>
          vault.tokens.create({ card: cardDetails(card) }).pipe(Effect.map((response) => response.id)),
        // The API has no route that attaches a method to a payment created
        // without one, so a method the payment does not already carry is
        // refused here instead of being silently dropped from the request.
        confirmPayment: confirm
      }

      return gateway
    })
  )
