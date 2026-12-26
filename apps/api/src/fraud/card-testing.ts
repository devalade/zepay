import { DateTime, Effect, Option } from "effect"
import { addressCountedAs, cardTestingReason } from "@zepay/core"
import type { PaymentIntent, Timestamp } from "@zepay/domain"
import { cardTriesSince, insertCardTry } from "../db/card-tries.ts"
import type { PaymentDeps } from "../payments/deps.ts"
import type { Shopper } from "./input.ts"

/**
 * Counts this card payment, then says why it must not reach a bank, if so. It
 * is written down before it counts the others, so payments sent all at once
 * see each other. Test payments are left alone, because developers repeat
 * declined cards on purpose, and so are renewals, where no shopper is there.
 */
export const cardTestingOf = (
  deps: PaymentDeps,
  payment: PaymentIntent,
  shopper: Shopper | undefined,
  keyMode: "test" | "live",
  at: Timestamp
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const method = payment.paymentMethod
    if (keyMode !== "live" || method?._tag !== "card" || shopper === undefined) {
      return undefined
    }
    const entry = {
      paymentId: payment.id,
      merchantId: payment.merchantId,
      card: Option.getOrUndefined(yield* deps.cardFingerprint(payment.merchantId, method.token)),
      address: shopper.address === undefined ? undefined : addressCountedAs(shopper.address)
    }
    yield* insertCardTry(deps.db, entry, DateTime.formatIso(at))
    const since = DateTime.formatIso(DateTime.subtract(at, { hours: 1 }))
    return cardTestingReason(yield* cardTriesSince(deps.db, entry, since))
  })
