import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { CaptureMode, ConnectorAccountId, CurrencyCode, Money } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const paymentMethodKinds = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const PaymentMethodKind = Schema.Literals(paymentMethodKinds)

export type PaymentMethodKind = typeof PaymentMethodKind.Type

export const RoutingCondition = Schema.Struct({
  currency: Schema.optionalKey(CurrencyCode),
  method: Schema.optionalKey(PaymentMethodKind),
  country: Schema.optionalKey(Schema.String),
  captureMode: Schema.optionalKey(CaptureMode)
})

export type RoutingCondition = typeof RoutingCondition.Type

export const RoutingRule = Schema.Struct({
  id: Schema.String,
  when: RoutingCondition,
  then: Schema.NonEmptyArray(ConnectorAccountId),
  enabled: Schema.Boolean
})

export type RoutingRule = typeof RoutingRule.Type

export const VolumeSplitEntry = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  weight: Schema.Int
})

export type VolumeSplitEntry = typeof VolumeSplitEntry.Type

export const BanditSettings = Schema.Struct({
  enabled: Schema.Boolean,
  explorationFloor: Schema.Finite,
  decay: Schema.Finite
})

export type BanditSettings = typeof BanditSettings.Type

export const RoutingConfig = Schema.Struct({
  rules: Schema.Array(RoutingRule),
  volumeSplit: Schema.optionalKey(Schema.NonEmptyArray(VolumeSplitEntry)),
  bandit: BanditSettings,
  maxAttempts: Schema.Int
})

export type RoutingConfig = typeof RoutingConfig.Type

export const RoutingSimulationRequest = Schema.Struct({
  amount: Money,
  currency: CurrencyCode,
  method: PaymentMethodKind,
  country: Schema.optionalKey(Schema.String),
  sampleSize: Schema.Int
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
    }),
    HttpApiEndpoint.post("simulate", "/routing/simulate", {
      headers: IdempotentHeaders,
      payload: RoutingSimulationRequest.pipe(HttpApiSchema.asJson()),
      success: RoutingSimulation,
      error: [MerchantNotFoundError, ...writeErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
