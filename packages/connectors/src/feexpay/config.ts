import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One FeexPay integration. `baseUrl` is the live host by default; a test
 * account points it at the sandbox host. The webhook secret is the
 * `fxp_whsec_…` secret typed into the dashboard.
 */
export const FeexpayConfig = Schema.Struct({
  apiKey: Schema.String.pipe(Schema.check(nonEmpty)),
  shopId: Schema.String.pipe(Schema.check(nonEmpty)),
  webhookSecret: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type FeexpayConfig = typeof FeexpayConfig.Type

export const feexpayLiveBaseUrl = "https://api-v2.feexpay.me"

export const feexpaySandboxBaseUrl = "https://sandbox-api.feexpay.me"

export const feexpayDefaults = { timeoutMs: 30_000 }
