import { Effect, Layer, Redacted } from "effect"
import {
  CurrentKeyMode,
  CurrentMerchant,
  CurrentSession,
  MerchantAuth,
  OperatorAuth,
  PublishableKeyAuth,
  toWireError
} from "@zepay/api-spec"

import type { DomainError } from "@zepay/domain"
import { Unauthorized } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { merchantForKey } from "../auth/keys.ts"
import type { MerchantKey } from "../auth/keys.ts"
import { operatorTokenMatches } from "../auth/operator.ts"
import { sessionMerchant } from "../auth/sessions.ts"
import { nowIso } from "../time.ts"
import { roomFor } from "../telemetry/page-errors.ts"
import { tellSecurity } from "../telemetry/security.ts"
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

// Someone guessing keys sends thousands; a few a minute already say so.
const hasRoom = roomFor(10)

const authenticate = (
  env: Env,
  kind: "secret" | "publishable",
  credential: Redacted.Redacted<string>
) =>
  Effect.gen(function* () {
    const key = yield* merchantForKey(env.DB, kind, Redacted.value(credential))
    if (key === undefined) {
      // A browser signed in by email sends an empty key beside its cookie.
      if (Redacted.value(credential) !== "" && hasRoom(Date.now())) {
        tellSecurity(env, { what: "key_refused", severity: "warn", body: "Someone used an API key that does not work" })
      }
      return yield* unauthorized()
    }
    return key
  })

const withMerchantKey = <A, E, R>(httpEffect: Effect.Effect<A, E, R>, key: MerchantKey) =>
  Effect.provideService(
    Effect.provideService(httpEffect, CurrentMerchant, key.merchantId),
    CurrentKeyMode,
    key.mode
  )

const authenticateSession = (db: D1Database, credential: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const key = yield* sessionMerchant(db, Redacted.value(credential), yield* nowIso)
    if (key === undefined) {
      return yield* unauthorized()
    }
    return key
  })

export const MerchantAuthLive = Layer.effect(
  MerchantAuth,
  Effect.map(Bindings, (env) => {
    const service: MerchantAuth["Service"] = {
      merchantKey: (httpEffect, { credential }) =>
        Effect.flatMap(authenticate(env, "secret", credential), (key) =>
          withMerchantKey(Effect.provideService(httpEffect, CurrentSession, undefined), key)
        ),
      sessionCookie: (httpEffect, { credential }) =>
        Effect.flatMap(authenticateSession(env.DB, credential), (key) =>
          withMerchantKey(Effect.provideService(httpEffect, CurrentSession, key.session), key)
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
        Effect.flatMap(authenticate(env, "publishable", credential), (key) => withMerchantKey(httpEffect, key))
    }
    return PublishableKeyAuth.of(service)
  })
)

// An absent or empty OPERATOR_TOKEN refuses every admin call: an operator that
// forgot to set the secret cannot accidentally leave the surface open.
export const OperatorAuthLive = Layer.effect(
  OperatorAuth,
  Effect.map(Bindings, (env) => {
    const service: OperatorAuth["Service"] = {
      operatorToken: (httpEffect, { credential }) =>
        Effect.flatMap(
          operatorTokenMatches(env.OPERATOR_TOKEN, Redacted.value(credential)),
          (matches) => (matches ? httpEffect : unauthorized())
        )
    }
    return OperatorAuth.of(service)
  })
)
