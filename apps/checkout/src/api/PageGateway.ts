import type {
  PublicCheckout,
  PublicCheckoutRequest,
  PublicQuote
} from "@zepay/api-spec"
import type { CurrencyCode, ProductId } from "@zepay/domain"
import { Context } from "effect"
import type { Effect } from "effect"
import type { CheckoutFailure } from "../domain/Failure.ts"

export interface PaymentPageGatewayShape {
  readonly loadQuote: (
    productId: ProductId,
    currency: CurrencyCode | undefined
  ) => Effect.Effect<PublicQuote, CheckoutFailure>
  readonly pay: (
    productId: ProductId,
    request: PublicCheckoutRequest
  ) => Effect.Effect<PublicCheckout, CheckoutFailure>
}

export class PaymentPageGateway extends Context.Service<PaymentPageGateway, PaymentPageGatewayShape>()(
  "paymentPage/PaymentPageGateway"
) {}
