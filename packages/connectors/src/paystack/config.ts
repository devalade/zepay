import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One Paystack integration. `baseUrl` is overridable for a proxy or a fixture
 * server, and never carries credentials. There is no default secret: a connector
 * without a configured key must fail at construction, not at the first charge.
 */
export const PaystackConfig = Schema.Struct({
  secretKey: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  /** Paystack needs a receipt address on every charge; used when a payment carries none in its metadata. */
  defaultEmail: Schema.optional(Schema.String),
  /** Deadline for one HTTP exchange, so a hung connection cannot hold a charge open. */
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type PaystackConfig = typeof PaystackConfig.Type

export const paystackBaseUrl = "https://api.paystack.co"

export const paystackDefaults = { timeoutMs: 30_000 }
