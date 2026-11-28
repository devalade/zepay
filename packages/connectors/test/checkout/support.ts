import { Duration, Effect, Layer, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { ConnectorAccountId, PaymentId, RefundId, TokenId } from "@zepay/domain"
import type { ConnectorShape } from "../../src/Connector.ts"
import { makeCheckoutConnector } from "../../src/checkout/index.ts"
import type { CheckoutConfigInput } from "../../src/checkout/index.ts"
import { makeNodeFixtureLoader } from "../../src/testkit/node.ts"
import { makeMockHttpClient } from "../../src/testkit/http.ts"
import type { MockRoute, RecordedRequest } from "../../src/testkit/http.ts"

export const fixtures = makeNodeFixtureLoader(new URL("../fixtures/checkout", import.meta.url).pathname)

export const testConfig: CheckoutConfigInput = {
  secretKey: "sk_test_fake",
  webhookSecret: "whsec_test_fake"
}

export const apiBase = "https://api.sandbox.checkout.com"

export const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

export interface RunResult<A> {
  readonly result: A
  readonly received: ReadonlyArray<RecordedRequest>
}

export const run = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>,
  config: CheckoutConfigInput = testConfig
): Effect.Effect<RunResult<A>, E> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const result = yield* use(makeCheckoutConnector(config)).pipe(Effect.provide(mock.layer))
    return { result, received: yield* mock.received }
  })

/** Synchronous headers as the provider sees them, matched case-insensitively. */
export const header = (request: RecordedRequest | undefined, name: string): string | undefined =>
  request === undefined
    ? undefined
    : Object.entries(request.headers).find(([key]) => key.toLowerCase() === name)?.[1]

/** A transport that answers after a delay, so a configured timeout can win. */
export const slowHttp = (delayMs: number): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sleep(Duration.millis(delayMs)).pipe(
        Effect.as(HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })))
      )
    )
  )
