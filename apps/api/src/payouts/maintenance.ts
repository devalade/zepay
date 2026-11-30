import { Effect, Schema } from "effect"
import { PayoutId as PayoutIdSchema } from "@zepay/domain"
import { processingPayouts } from "../db/payouts.ts"
import { sendPayout } from "./client.ts"

const decodePayoutId = Schema.decodeUnknownSync(PayoutIdSchema)

/** Do not ask about a payout the create call just accepted. */
const settleAfterMs = 60_000

const batchSize = 50

/**
 * Asks every provider about the payouts it accepted but never settled. A
 * timeout after sending leaves the payout processing; this sweep is what turns
 * one into succeeded or failed without ever sending it twice.
 */
export const settleProcessingPayouts = (
  env: Env,
  scheduledTime: number
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const updatedBefore = new Date(scheduledTime - settleAfterMs).toISOString()
    const rows = yield* processingPayouts(env.DB, updatedBefore, batchSize)
    let settled = 0
    for (const row of rows) {
      const payoutId = decodePayoutId(row.id)
      const outcome = yield* Effect.result(
        sendPayout(env, payoutId, {
          _tag: "sync",
          payoutId: row.id,
          idempotencyKey: `sync:${row.id}`,
          requestHash: "sync",
          now: new Date(scheduledTime).toISOString()
        })
      )
      if (outcome._tag === "Success") {
        settled += 1
      } else {
        yield* Effect.logWarning(`payout ${row.id} sync failed: ${outcome.failure._tag}`)
      }
    }
    return settled
  })
