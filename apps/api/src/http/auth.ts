import { Effect, Layer, Redacted } from "effect"
import { CurrentMerchant, MerchantAuth, PublishableKeyAuth, toWireError } from "@zepay/api-spec"

import type { DomainError } from "@zepay/domain"
import { Unauthorized } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { merchantForKey } from "../auth/keys.ts"
import { traceId } from "./trace.ts"

export const failWire = Effect.fnUntraced(function* (error: DomainError) {
  const requestTraceId = yield* traceId
  return yield* Effect.fail(toWireError(error, { traceId: requestTraceId }).body)
})

const failValue: (value: unknown) => Effect.Effect<never, unknown> = (value) => Effect.fail(value)

// A middleware has no static requirement slot for the request's trace id, so it
// reads the service the HTTP edge provided on the same fibre.
const unauthorized = (): Effect.Effect<never, unknown> =>
  Effect.gen(function* () {
    const requestTraceId = yield* traceId
    return yield* failValue(toWireError(new Unauthorized(), { traceId: requestTraceId }).body)
  })

const authenticate = (
  db: D1Database,
  kind: "secret" | "publishable",
  credential: Redacted.Redacted<string>
) =>
  Effect.gen(function* () {
    const merchantId = yield* merchantForKey(db, kind, Redacted.value(credential))
    if (merchantId === undefined) {
      return yield* unauthorized()
    }
    return merchantId
  })

export const MerchantAuthLive = Layer.effect(
  MerchantAuth,
  Effect.map(Bindings, (env) => {
    const service: MerchantAuth["Service"] = {
      merchantKey: (httpEffect, { credential }) =>
        Effect.flatMap(authenticate(env.DB, "secret", credential), (merchantId) =>
          Effect.provideService(httpEffect, CurrentMerchant, merchantId)
        )
    }
    return MerchantAuth.of(service)
  })
)

export const PublishableKeyAuthLive = Layer.effect(
  PublishableKeyAuth,
  Effect.map(Bindings, (env) => {
    const service: PublishableKeyAuth["Service"] = {
      publishableKey: (httpEffect, { credential }) =>
        Effect.flatMap(authenticate(env.DB, "publishable", credential), (merchantId) =>
          Effect.provideService(httpEffect, CurrentMerchant, merchantId)
        )
    }
    return PublishableKeyAuth.of(service)
  })
)
