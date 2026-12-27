import { Effect } from "effect"
import { addressCountedAs } from "@zepay/core"
import { RateLimited } from "@zepay/domain"
import type { MerchantId } from "@zepay/domain"
import { bumpAuthAttempt } from "../db/sessions.ts"

const windowMs = 15 * 60 * 1000

export const windowStartOf = (at: string): string =>
  new Date(Math.floor(Date.parse(at) / windowMs) * windowMs).toISOString()

/** Thousands of phones on a mobile network share one address, so a busy seller's shoppers fit under it. */
export const paymentStartLimit = 100

/**
 * Stops one address from filling a seller's account with payments nobody
 * pays. It is counted per seller and never for the seller as a whole, because
 * then anyone could close a seller's page to every shopper.
 */
export const limitPaymentStarts = (
  db: D1Database,
  merchantId: MerchantId,
  address: string | undefined,
  at: string
): Effect.Effect<void, RateLimited> =>
  Effect.gen(function* () {
    if (address === undefined) {
      return
    }
    const started = yield* bumpAuthAttempt(db, `pay:${merchantId}:${addressCountedAs(address)}`, windowStartOf(at))
    if (started > paymentStartLimit) {
      return yield* Effect.fail(new RateLimited())
    }
  })
