import { CurrentKeyMode, CurrentMerchant } from "@zepay/api-spec"
import { PaymentNotFound } from "@zepay/domain"
import type { PaymentId } from "@zepay/domain"
import { Effect } from "effect"
import { paymentRow } from "../db/payments.ts"
import { intentOf, send } from "./client.ts"

/**
 * Passes only a payment of this merchant, in the mode the request is in. A
 * payment DO answers to its ID alone, so every request about one goes through
 * here first.
 */
export const paymentHere = (env: Env, paymentId: PaymentId) =>
  Effect.gen(function* () {
    const merchantId = yield* CurrentMerchant
    const row = yield* paymentRow(env.DB, merchantId, paymentId)
    if (row !== undefined) {
      if ((row.key_mode ?? "test") !== (yield* CurrentKeyMode)) {
        return yield* Effect.fail(new PaymentNotFound({ paymentId }))
      }
      return
    }
    // The list may lag behind the payment itself, so ask the payment whose it is.
    const intent = yield* intentOf(yield* send(env, paymentId, { _tag: "get", paymentId }))
    if (intent.merchantId !== merchantId) {
      return yield* Effect.fail(new PaymentNotFound({ paymentId }))
    }
  })
