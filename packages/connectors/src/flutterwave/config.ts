import type { CountryCode } from "../protocol.ts"

/**
 * One Flutterwave merchant account. `secretKey` signs every API call and
 * `webhookSecretHash` is the value typed into the dashboard's secret hash
 * field, so neither has a default here.
 */
export interface FlutterwaveConfig {
  readonly secretKey: string
  readonly webhookSecretHash: string
  readonly merchantCountry?: CountryCode
  readonly baseUrl?: string
  readonly requestTimeoutMs?: number
  readonly rateLimitRetryAfterMs?: number
}

export interface ResolvedFlutterwaveConfig {
  readonly secretKey: string
  readonly webhookSecretHash: string
  readonly merchantCountry: CountryCode | undefined
  readonly baseUrl: string
  readonly requestTimeoutMs: number
  readonly rateLimitRetryAfterMs: number
}

export const flutterwaveApiBaseUrl = "https://api.flutterwave.com/v3"

export const flutterwaveRequestTimeoutMs = 30_000

export const flutterwaveRateLimitRetryAfterMs = 60_000

export const resolveFlutterwaveConfig = (config: FlutterwaveConfig): ResolvedFlutterwaveConfig => ({
  secretKey: config.secretKey,
  webhookSecretHash: config.webhookSecretHash,
  merchantCountry: config.merchantCountry,
  baseUrl: config.baseUrl ?? flutterwaveApiBaseUrl,
  requestTimeoutMs: config.requestTimeoutMs ?? flutterwaveRequestTimeoutMs,
  rateLimitRetryAfterMs: config.rateLimitRetryAfterMs ?? flutterwaveRateLimitRetryAfterMs
})
