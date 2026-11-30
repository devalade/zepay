import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One FedaPay integration. `baseUrl` is the live host by default; a test
 * account points it at the sandbox host. The webhook secret is the endpoint
 * secret typed into the dashboard.
 */
export const FedapayConfig = Schema.Struct({
  secretKey: Schema.String.pipe(Schema.check(nonEmpty)),
  webhookSecret: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type FedapayConfig = typeof FedapayConfig.Type

export const fedapayLiveBaseUrl = "https://api.fedapay.com/v1"

export const fedapaySandboxBaseUrl = "https://sandbox-api.fedapay.com/v1"

export const fedapayDefaults = { timeoutMs: 30_000 }
