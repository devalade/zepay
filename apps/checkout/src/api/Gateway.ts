import type { CheckoutSessionId, PaymentIntent, PaymentMethod, TokenId } from "@zepay/domain"
import type { CheckoutSessionView } from "@zepay/api-spec"
import { Context } from "effect"
import type { Effect } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import type { CheckoutFailure } from "../domain/Failure.ts"

export interface CheckoutGatewayShape {
  readonly loadCheckout: (session: CheckoutSessionId) => Effect.Effect<CheckoutSessionView, CheckoutFailure>
  readonly tokenizeCard: (session: CheckoutSessionId, card: CardPayload) => Effect.Effect<TokenId, CheckoutFailure>
  readonly confirmPayment: (
    session: CheckoutSessionId,
    method?: PaymentMethod
  ) => Effect.Effect<PaymentIntent, CheckoutFailure>
  readonly refreshPayment: (session: CheckoutSessionId) => Effect.Effect<PaymentIntent, CheckoutFailure>
}

export class CheckoutGateway extends Context.Service<CheckoutGateway, CheckoutGatewayShape>()(
  "checkout/CheckoutGateway"
) {}
