import type { PaymentId, PaymentIntent, PaymentMethod, TokenId } from "@zepay/domain"
import { Context } from "effect"
import type { Effect } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import type { CheckoutFailure } from "../domain/Failure.ts"

export interface CheckoutGatewayShape {
  readonly loadPayment: (id: PaymentId) => Effect.Effect<PaymentIntent, CheckoutFailure>
  readonly tokenizeCard: (card: CardPayload) => Effect.Effect<TokenId, CheckoutFailure>
  readonly confirmPayment: (id: PaymentId, method: PaymentMethod) => Effect.Effect<PaymentIntent, CheckoutFailure>
  readonly refreshPayment: (id: PaymentId) => Effect.Effect<PaymentIntent, CheckoutFailure>
}

export class CheckoutGateway extends Context.Service<CheckoutGateway, CheckoutGatewayShape>()(
  "checkout/CheckoutGateway"
) {}
