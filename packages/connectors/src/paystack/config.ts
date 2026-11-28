import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))

/**
 * One Paystack integration. `baseUrl` is overridable for a proxy or a fixture
 * server, and never carries credentials. There is no default secret: a connector
 * without a configured key must fail at construction, not at the first charge.
 */
export const PaystackConfig = Schema.Struct({
  secretKey: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  /** Paystack needs a receipt address on every charge; used when a payment carries none in its metadata. */
  defaultEmail: Schema.optional(Schema.String)
})

export type PaystackConfig = typeof PaystackConfig.Type

export const paystackBaseUrl = "https://api.paystack.co"
