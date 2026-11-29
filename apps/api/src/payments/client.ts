import { Effect, Schema } from "effect"
import type { DomainError, PaymentIntent, PaymentId, Refund } from "@zepay/domain"
import { PaymentIntent as PaymentIntentSchema, Refund as RefundSchema } from "@zepay/domain"
import { hexOf } from "../auth/keys.ts"
import { decodeError, DoResultSchema } from './protocol.ts';
import type { DoCommand, DoResult, PaymentStub } from './protocol.ts';

export type DoSuccess = Extract<DoResult, { readonly ok: true }>

export const requestHash = (descriptor: string): Effect.Effect<string> =>
  Effect.promise(async () => hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(descriptor))))

export const send = (env: Env, paymentId: PaymentId, command: DoCommand): Effect.Effect<DoSuccess, DomainError> =>
  Effect.gen(function* () {
    const stub: PaymentStub = env.PAYMENT.get(env.PAYMENT.idFromName(paymentId))
    const json = yield* Effect.tryPromise({
      try: () => stub.execute(JSON.stringify(command)),
      catch: (cause) =>
        new Error(`PaymentDO ${command._tag} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    }).pipe(Effect.orDie)
    const result: DoResult = Schema.decodeUnknownSync(DoResultSchema)(JSON.parse(String(json)))
    if (!result.ok) {
      return yield* Effect.fail(decodeError(result.error))
    }
    return result
  })

export const intentOf = (result: DoSuccess): Effect.Effect<PaymentIntent> =>
  Schema.decodeUnknownEffect(PaymentIntentSchema)(JSON.parse(result.body)).pipe(Effect.orDie)

export const refundOf = (result: DoSuccess): Effect.Effect<Refund> =>
  Schema.decodeUnknownEffect(RefundSchema)(JSON.parse(result.body)).pipe(Effect.orDie)
