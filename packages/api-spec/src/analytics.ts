import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { ConnectorAccountId, CurrencyCode, Money, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { requestErrors } from "./errors.ts"
import { PaymentMethodFilter } from "./payments.ts"

export const AnalyticsWindow = Schema.Struct({
  from: Timestamp,
  to: Timestamp
})

export type AnalyticsWindow = typeof AnalyticsWindow.Type

export const NetworkTokenRate = Schema.Struct({
  attempts: Schema.Int,
  authorizationRate: Schema.Finite
})

export type NetworkTokenRate = typeof NetworkTokenRate.Type

export const NetworkTokenAnalytics = Schema.Struct({
  withToken: NetworkTokenRate,
  withoutToken: NetworkTokenRate
})

export type NetworkTokenAnalytics = typeof NetworkTokenAnalytics.Type

export const ConnectorAnalytics = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  payments: Schema.Int,
  authorizationRate: Schema.Finite,
  approvals: Schema.Int,
  currency: CurrencyCode,
  fees: Money,
  costPerApproval: Money,
  effectiveRateBps: Schema.Int,
  estimatedShare: Schema.Finite,
  /** Present only when the account has attempts in both groups. */
  networkTokens: Schema.optionalKey(NetworkTokenAnalytics)
})

export type ConnectorAnalytics = typeof ConnectorAnalytics.Type

export const ErrorClassAnalytics = Schema.Struct({
  code: Schema.String,
  count: Schema.Int
})

export type ErrorClassAnalytics = typeof ErrorClassAnalytics.Type

// Money taken for the payments created on one UTC day, per currency. Approved
// money that is still held is not in it.
export const DayVolume = Schema.Struct({
  day: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  volume: Money,
  payments: Schema.Int
})

export type DayVolume = typeof DayVolume.Type

export const MethodVolume = Schema.Struct({
  method: PaymentMethodFilter,
  volume: Money,
  payments: Schema.Int
})

export type MethodVolume = typeof MethodVolume.Type

export const AnalyticsOverview = Schema.Struct({
  window: AnalyticsWindow,
  payments: Schema.Int,
  authorized: Schema.Int,
  authorizationRate: Schema.Finite,
  volume: Schema.Array(Money),
  byDay: Schema.Array(DayVolume),
  byMethod: Schema.Array(MethodVolume),
  // Money recovered from soft-declined off-session payments in the window.
  recovered: Schema.Array(Money),
  byConnector: Schema.Array(ConnectorAnalytics),
  byErrorClass: Schema.Array(ErrorClassAnalytics)
})

export type AnalyticsOverview = typeof AnalyticsOverview.Type

export const AnalyticsOverviewQuery = Schema.Struct({
  from: Schema.optionalKey(Timestamp),
  to: Schema.optionalKey(Timestamp)
})

export type AnalyticsOverviewQuery = typeof AnalyticsOverviewQuery.Type

export const AnalyticsGroup = HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("overview", "/analytics/overview", {
      query: AnalyticsOverviewQuery,
      success: AnalyticsOverview,
      error: requestErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
