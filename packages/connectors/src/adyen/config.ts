import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) =>
  value.length > 0 ? undefined : "expected a non-empty value"
)

const nonNegativeInt = Schema.makeFilter((value: number) =>
  value >= 0 ? undefined : "expected a non-negative integer"
)

/**
 * Everything a merchant has to supply. The API key and the HMAC key are
 * secrets, so they have no default here; only a caller holding the connector
 * account configuration can build one.
 */
const AdyenCredentials = {
  apiKey: Schema.String.pipe(Schema.check(nonEmpty)),
  merchantAccount: Schema.String.pipe(Schema.check(nonEmpty)),
  hmacKey: Schema.String.pipe(Schema.check(nonEmpty)),
  timeoutMs: Schema.Int.pipe(Schema.check(nonNegativeInt))
}

export const AdyenTestConfig = Schema.Struct({
  environment: Schema.Literal("test"),
  ...AdyenCredentials
})

export type AdyenTestConfig = typeof AdyenTestConfig.Type

/**
 * Live requests go to a company-specific hostname, so the prefix is part of
 * the config rather than something the adapter invents.
 */
export const AdyenLiveConfig = Schema.Struct({
  environment: Schema.Literal("live"),
  urlPrefix: Schema.String.pipe(Schema.check(nonEmpty)),
  ...AdyenCredentials
})

export type AdyenLiveConfig = typeof AdyenLiveConfig.Type

export const AdyenConfig = Schema.Union([AdyenTestConfig, AdyenLiveConfig])

export type AdyenConfig = typeof AdyenConfig.Type

export const adyenDefaults = {
  environment: "test",
  timeoutMs: 30_000
} as const

export const baseUrlOf = (config: AdyenConfig): string =>
  config.environment === "test"
    ? "https://checkout-test.adyen.com/v71"
    : `https://${config.urlPrefix}-checkout-live.adyenpayments.com/checkout/v71`
