import { Duration, Effect, Layer } from "effect"
import type { Clock } from "effect"
import { Schema } from "effect"
import { HttpClient } from "effect/http"
import { ConnectorAccountId, makeMoney, PaymentId, RefundId, Timestamp, TokenId } from "@zepay/domain"
import type { Money, PaymentMethod } from "@zepay/domain"
import { Connector } from "../src/Connector.ts"
import type { AuthorizeRequest } from "../src/protocol.ts"
import { makeSimulatorLayer } from "../src/simulator/index.ts"
import type { SimulatorConfig } from "../src/simulator/index.ts"

export const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const plainToken = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const threeDsToken = Schema.decodeSync(TokenId)("tok_01ARZ3DSEKTSV4RRFFQ69G5FAV")

export const ngn = (amount: bigint): Money => makeMoney(amount, "NGN")

export const timestamp = (iso: string) => Schema.decodeSync(Timestamp)(iso)

export const card = (token: TokenId): PaymentMethod => ({ _tag: "card", token })

export const authorizeRequest = (overrides: Partial<AuthorizeRequest>): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: ngn(1000n),
  captureMode: "automatic",
  paymentMethod: card(plainToken),
  idempotencyKey: "attempt-1",
  metadata: {},
  ...overrides
})

export const offlineHttp = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die(new Error("the simulator must not reach the network")))
)

/** Records the millisecond duration of every `sleep` and reports `nowMillis`. */
export const recordingClock = (durations: Array<number>, nowMillis: number): Clock.Clock => ({
  currentTimeMillisUnsafe: () => nowMillis,
  currentTimeMillis: Effect.succeed(nowMillis),
  currentTimeNanosUnsafe: () => BigInt(nowMillis) * 1_000_000n,
  currentTimeNanos: Effect.succeed(BigInt(nowMillis) * 1_000_000n),
  monotonicTimeNanosUnsafe: () => 0n,
  monotonicTimeNanos: Effect.succeed(0n),
  sleep: (duration) =>
    Effect.sync(() => {
      durations.push(Duration.toMillis(duration))
    })
})

export const withConnector = <A, E>(
  config: SimulatorConfig,
  use: (connector: Connector["Service"]) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<A, E> =>
  Effect.flatMap(Connector, use).pipe(Effect.provide(makeSimulatorLayer(config)), Effect.provide(offlineHttp))
