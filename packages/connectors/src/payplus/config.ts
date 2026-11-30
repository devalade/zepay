import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One PayPlus Africa integration. `baseUrl` is the live host by default; the
 * test platform URL is unconfirmed, so a test account points it elsewhere.
 */
export const PayplusConfig = Schema.Struct({
  apiKey: Schema.String.pipe(Schema.check(nonEmpty)),
  token: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type PayplusConfig = typeof PayplusConfig.Type

export const payplusLiveBaseUrl = "https://app.payplus.africa"

/** Where PayPlus posts a payment callback: Zepay's inbound webhook for one account. */
export const payplusCallbackBaseUrl = "https://zepay.zecreator.com"

export const payplusCallbackUrlOf = (connectorAccountId: string): string =>
  `${payplusCallbackBaseUrl}/webhooks/payplus/${connectorAccountId}`

export const payplusDefaults = { timeoutMs: 30_000 }
