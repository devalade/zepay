import { makeZepayClient } from "@zepay/sdk"
import { Effect, Layer } from "effect"
import { PaymentPageGateway } from "./PageGateway.ts"
import type { PaymentPageGatewayShape } from "./PageGateway.ts"

export interface PageLiveConfig {
  readonly baseUrl: string
}

/**
 * The payment page reads a public quote and starts a payment. It needs no key:
 * neither call exposes anything a buyer of the product may not see.
 */
export const pageGatewayLayer = (config: PageLiveConfig): Layer.Layer<PaymentPageGateway> =>
  Layer.effect(
    PaymentPageGateway,
    Effect.gen(function* () {
      const client = yield* makeZepayClient({ baseUrl: config.baseUrl })
      const gateway: PaymentPageGatewayShape = {
        loadQuote: (productId, currency) =>
          client.publicProducts.quote(productId, currency === undefined ? {} : { currency }),
        pay: (productId, request) => client.publicProducts.pay(productId, request),
        loadSubscription: (token) => client.publicSubscriptions.get(token),
        cancelSubscription: (token) => client.publicSubscriptions.cancel(token),
        startRenewal: (token, requestKey) =>
          client.publicSubscriptions.renewal(token, { requestKey })
      }
      return gateway
    })
  )
