import { Schema } from "effect"
import { SubscriptionId } from "../ids.ts"

export class SubscriptionNotFound extends Schema.TaggedError<SubscriptionNotFound>()(
  "SubscriptionNotFound",
  { subscriptionId: SubscriptionId }
) {}

/** The subscription is not in a state where this change is allowed. */
export class InvalidSubscriptionTransition extends Schema.TaggedError<InvalidSubscriptionTransition>()(
  "InvalidSubscriptionTransition",
  { from: Schema.String, to: Schema.String }
) {}

/** A subscriber link is unknown, expired or forged, so it reveals nothing. */
export class SubscriptionLinkInvalid extends Schema.TaggedError<SubscriptionLinkInvalid>()(
  "SubscriptionLinkInvalid",
  {}
) {}

export const SubscriptionError = Schema.Union([
  SubscriptionNotFound,
  InvalidSubscriptionTransition,
  SubscriptionLinkInvalid
])

export type SubscriptionError = typeof SubscriptionError.Type
