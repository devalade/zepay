import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { CaptureMode, ConnectorAccountId, CurrencyCode, Money } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const paymentMethodKinds = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const PaymentMethodKind = Schema.Literals(paymentMethodKinds)

export type PaymentMethodKind = typeof PaymentMethodKind.Type

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))
const UnitInterval = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const CountryAlpha2 = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u))

export const AmountClause = Schema.Struct({
  minMinor: Schema.optionalKey(Schema.BigIntFromString),
  maxMinor: Schema.optionalKey(Schema.BigIntFromString)
})

export type AmountClause = typeof AmountClause.Type

export const RoutingCondition = Schema.Struct({
  currency: Schema.optionalKey(CurrencyCode),
  method: Schema.optionalKey(PaymentMethodKind),
  country: Schema.optionalKey(CountryAlpha2),
  captureMode: Schema.optionalKey(CaptureMode),
  amount: Schema.optionalKey(AmountClause)
})

export type RoutingCondition = typeof RoutingCondition.Type

export const RoutingRule = Schema.Struct({
  id: Schema.NonEmptyString,
  when: RoutingCondition,
  accounts: Schema.NonEmptyArray(ConnectorAccountId)
})

export type RoutingRule = typeof RoutingRule.Type

export const SplitWeight = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  weight: PositiveInt
})

export type SplitWeight = typeof SplitWeight.Type

export const WeightedSplit = Schema.Struct({
  weights: Schema.NonEmptyArray(SplitWeight)
})

export type WeightedSplit = typeof WeightedSplit.Type

export const BanditSettings = Schema.Struct({
  explorationFloor: UnitInterval,
  decay: Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1))
})

export type BanditSettings = typeof BanditSettings.Type

// These names and bounds are the core engine's RoutingConfig, so a PUT body
// decodes with decodeRoutingConfig unchanged. Engine-only knobs (breaker,
// timeBudgetMs, the bandit prior) stay off the merchant surface.
export const RoutingOptimization = Schema.Literals(["approval", "balanced"])

export type RoutingOptimization = typeof RoutingOptimization.Type

export const RoutingConfig = Schema.Struct({
  rules: Schema.Array(RoutingRule),
  split: Schema.optionalKey(WeightedSplit),
  bandit: BanditSettings,
  maxAttempts: PositiveInt,
  optimize: Schema.optionalKey(RoutingOptimization)
})

export type RoutingConfig = typeof RoutingConfig.Type

export const RoutingSimulationRequest = Schema.Struct({
  amount: Money,
  currency: CurrencyCode,
  method: PaymentMethodKind,
  country: Schema.optionalKey(CountryAlpha2),
  sampleSize: PositiveInt
})

export type RoutingSimulationRequest = typeof RoutingSimulationRequest.Type

export const RoutingSimulationEntry = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  selections: Schema.Int,
  share: Schema.Finite
})

export type RoutingSimulationEntry = typeof RoutingSimulationEntry.Type

export const RoutingSimulation = Schema.Struct({
  sampleSize: Schema.Int,
  results: Schema.Array(RoutingSimulationEntry)
})

export type RoutingSimulation = typeof RoutingSimulation.Type

export const RoutingGroup = HttpApiGroup.make("routing")
  .add(
    HttpApiEndpoint.get("get", "/routing", {
      success: RoutingConfig,
      error: requestErrors
    }),
    HttpApiEndpoint.put("put", "/routing", {
      headers: IdempotentHeaders,
      payload: RoutingConfig.pipe(HttpApiSchema.asJson()),
      success: RoutingConfig,
      error: [MerchantNotFoundError, ...writeErrors]
    })
      // The generated OpenAPI already says these objects are closed, so the
      // server has to reject unknown keys instead of silently dropping them.
      .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" }),
    HttpApiEndpoint.post("simulate", "/routing/simulate", {
      headers: IdempotentHeaders,
      payload: RoutingSimulationRequest.pipe(HttpApiSchema.asJson()),
      success: RoutingSimulation,
      error: [MerchantNotFoundError, ...writeErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
