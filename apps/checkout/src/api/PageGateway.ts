import type {
  CheckoutSessionView,
  PublicCheckout,
  PublicCheckoutRequest,
  PublicQuote,
  SubscriberView,
} from "@zepay/api-spec"
import type { CheckoutSessionId, CurrencyCode, PaymentIntent, PaymentMethod, ProductId, TokenId } from "@zepay/domain"
import { Context } from "effect"
import type { Effect } from "effect"
import type { CardPayload } from "../domain/Card.ts"
import type { CheckoutFailure } from "../domain/Failure.ts"

/**
 * The payment page's calls. It reads a public quote and opens a session for
 * the picked price, then reads, tokenizes and confirms through that session,
 * never through a URL it parses.
 */
export interface PaymentPageGatewayShape {
  readonly loadQuote: (
    productId: ProductId,
    currency: CurrencyCode | undefined
  ) => Effect.Effect<PublicQuote, CheckoutFailure>
  readonly openSession: (
    productId: ProductId,
    request: PublicCheckoutRequest
  ) => Effect.Effect<PublicCheckout, CheckoutFailure>
  readonly loadSession: (session: CheckoutSessionId) => Effect.Effect<CheckoutSessionView, CheckoutFailure>
  readonly tokenizeCard: (
    session: CheckoutSessionId,
    card: CardPayload
  ) => Effect.Effect<TokenId, CheckoutFailure>
  readonly confirmPayment: (
    session: CheckoutSessionId,
    method: PaymentMethod
  ) => Effect.Effect<PaymentIntent, CheckoutFailure>
  readonly loadSubscription: (token: string) => Effect.Effect<SubscriberView, CheckoutFailure>
  readonly cancelSubscription: (token: string) => Effect.Effect<SubscriberView, CheckoutFailure>
  readonly startRenewal: (
    token: string,
    requestKey: string
  ) => Effect.Effect<PublicCheckout, CheckoutFailure>
}

export class PaymentPageGateway extends Context.Service<PaymentPageGateway, PaymentPageGatewayShape>()(
  "paymentPage/PaymentPageGateway"
) {}
