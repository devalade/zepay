import type {
  AttemptResult,
  ConnectorAccountId,
  ConnectorError,
  MerchantId,
  Money,
  PaymentMethod
} from "@zepay/domain"
import { toPublicCode } from "@zepay/domain"

export const amountBands = [
  "lt_100",
  "lt_1000",
  "lt_10000",
  "lt_100000",
  "lt_1000000",
  "gte_1000000"
] as const

export type AmountBand = (typeof amountBands)[number]

/**
 * Bands are minor units, so the same band means different money per currency.
 * Currency travels as its own blob; the band exists only because Analytics
 * Engine cannot group a float, and a per-currency histogram beats no histogram.
 */
export const bandOf = (minor: bigint): AmountBand => {
  if (minor < 100n) {
    return "lt_100"
  }
  if (minor < 1000n) {
    return "lt_1000"
  }
  if (minor < 10_000n) {
    return "lt_10000"
  }
  if (minor < 100_000n) {
    return "lt_100000"
  }
  if (minor < 1_000_000n) {
    return "lt_1000000"
  }
  return "gte_1000000"
}

export interface AttemptFacts {
  readonly merchantId: MerchantId
  readonly connectorAccountId: ConnectorAccountId
  readonly connector: string
  readonly method: PaymentMethod["_tag"]
  readonly country: string
  readonly amount: Money
  readonly result: AttemptResult
  readonly latencyMs: number
  readonly error?: ConnectorError | undefined
}

export interface AttemptDatapoint {
  readonly merchantId: string
  readonly connectorAccountId: string
  readonly connector: string
  readonly method: PaymentMethod["_tag"]
  readonly currency: string
  readonly country: string
  readonly band: AmountBand
  readonly outcome: AttemptResult
  readonly code: string
  readonly errorTag: string
  readonly declineCode: string
  readonly amountMinor: number
  readonly latencyMs: number
  readonly authorized: 0 | 1
}

export const datapointOf = (facts: AttemptFacts): AttemptDatapoint => {
  const error = facts.error
  return {
    merchantId: facts.merchantId,
    connectorAccountId: facts.connectorAccountId,
    connector: facts.connector,
    method: facts.method,
    currency: facts.amount.currency,
    country: facts.country,
    band: bandOf(facts.amount.amount),
    outcome: facts.result,
    code: error === undefined ? "" : toPublicCode(error),
    errorTag: error === undefined ? "" : error._tag,
    declineCode: error !== undefined && error._tag === "ConnectorDeclined" ? error.declineCode : "",
    // Doubles are float64. A payment beyond 2^53 minor units would round here;
    // the band is the dimension that stays exact at any size.
    amountMinor: Number(facts.amount.amount),
    latencyMs: facts.latencyMs,
    authorized: facts.result === "authorized" || facts.result === "captured" ? 1 : 0
  }
}

/**
 * Analytics Engine stores datapoints positionally, so the order below is the
 * schema. A reader queries `blob1`, `double3` and so on; changing the order
 * silently rewrites history. Append, never reorder.
 *
 * indexes[0] merchant id
 * blobs: 0 connectorAccountId, 1 connector, 2 method, 3 currency, 4 country,
 *        5 amount band, 6 outcome, 7 error code, 8 error tag, 9 decline code
 * doubles: 0 amount minor units, 1 latency ms, 2 authorized (0 or 1)
 */
export const toDataPoint = (point: AttemptDatapoint): AnalyticsEngineDataPoint => ({
  indexes: [point.merchantId],
  blobs: [
    point.connectorAccountId,
    point.connector,
    point.method,
    point.currency,
    point.country,
    point.band,
    point.outcome,
    point.code,
    point.errorTag,
    point.declineCode
  ],
  doubles: [point.amountMinor, point.latencyMs, point.authorized]
})
