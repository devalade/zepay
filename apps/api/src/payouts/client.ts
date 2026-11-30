import { Effect, Schema } from "effect"
import type { DomainError, Payout, PayoutId } from "@zepay/domain"
import { Payout as PayoutSchema } from "@zepay/domain"
import { decodeError, DoResultSchema } from "../payments/protocol.ts"
import type { DoResult } from "../payments/protocol.ts"
import type { PayoutDoCommand, PayoutStub } from "./store.ts"

export type PayoutDoSuccess = Extract<DoResult, { readonly ok: true }>

export const sendPayout = (
  env: Env,
  payoutId: PayoutId,
  command: PayoutDoCommand
): Effect.Effect<PayoutDoSuccess, DomainError> =>
  Effect.gen(function* () {
    const stub: PayoutStub = env.PAYOUT.get(env.PAYOUT.idFromName(payoutId))
    const json = yield* Effect.tryPromise({
      try: () => stub.execute(JSON.stringify(command)),
      catch: (cause) =>
        new Error(`PayoutDO ${command._tag} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    }).pipe(Effect.orDie)
    const result: DoResult = Schema.decodeUnknownSync(DoResultSchema)(JSON.parse(String(json)))
    if (!result.ok) {
      return yield* Effect.fail(decodeError(result.error))
    }
    return result
  })

export const payoutOf = (result: PayoutDoSuccess): Effect.Effect<Payout> =>
  Schema.decodeUnknownEffect(PayoutSchema)(JSON.parse(result.body)).pipe(Effect.orDie)
