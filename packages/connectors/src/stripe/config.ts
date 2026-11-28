import { Schema } from "effect"

export const stripeApiBase = "https://api.stripe.com/v1"

const nonEmpty = Schema.makeFilter((value: string) =>
  value.length > 0 ? undefined : "expected a non-empty string"
)

const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

const nonNegative = Schema.makeFilter((value: number) =>
  value >= 0 ? undefined : "expected a non-negative integer"
)

/**
 * Credentials and limits for one Stripe account. `secretKey` and
 * `webhookSecret` have no default, so a run without configured secrets fails
 * at the boundary instead of reaching Stripe with a placeholder.
 * `webhookToleranceSeconds` of 0 disables the replay window, matching Stripe's
 * own rule that a zero tolerance turns the recency check off.
 */
export const StripeConfig = Schema.Struct({
  secretKey: Schema.String.pipe(Schema.check(nonEmpty)),
  webhookSecret: Schema.String.pipe(Schema.check(nonEmpty)),
  timeoutMs: Schema.Int.pipe(Schema.check(positive)),
  webhookToleranceSeconds: Schema.Int.pipe(Schema.check(nonNegative))
})

export type StripeConfig = typeof StripeConfig.Type

export const stripeDefaults: Pick<StripeConfig, "timeoutMs" | "webhookToleranceSeconds"> = {
  timeoutMs: 30_000,
  webhookToleranceSeconds: 300
}
