import { Effect, Schema } from "effect"
import { Subscription } from "@zepay/domain"
import type { Subscription as SubscriptionType } from "@zepay/domain"
import type { WebhookEventName } from "@zepay/api-spec"
import { insertNamedEvent } from "../db/webhooks.ts"
import { enqueueNamedDeliveries } from "../webhooks/outbound.ts"
import type { DeliveryTarget } from "../webhooks/outbound.ts"

const encodeSubscription = Schema.encodeSync(Subscription)

/**
 * A subscription event is stored with its own payload, then fanned out through
 * the same delivery rows, retries and signatures a payment event uses.
 */
export const enqueueSubscriptionEvent = (
  target: DeliveryTarget,
  subscription: SubscriptionType,
  names: ReadonlyArray<WebhookEventName>,
  at: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (names.length === 0) {
      return
    }
    const eventId = yield* target.ids.eventId()
    yield* insertNamedEvent(target.db, {
      eventId,
      merchantId: subscription.merchantId,
      type: names[0] ?? "",
      dataJson: JSON.stringify(encodeSubscription(subscription)),
      at
    })
    yield* enqueueNamedDeliveries(target, subscription.merchantId, eventId, names, at)
  })
