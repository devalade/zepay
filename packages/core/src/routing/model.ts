import {
  CaptureMode as CaptureModeSchema,
  ConnectorAccountId as ConnectorAccountIdSchema,
  CurrencyCode as CurrencyCodeSchema,
  FeeSchedule as FeeScheduleSchema,
  MobileMoneyProvider as MobileMoneyProviderSchema,
  Money as MoneySchema,
  PaymentMethod as PaymentMethodSchema
} from "@zepay/domain"
import type { ConnectorAccountId, PaymentMethod } from "@zepay/domain"
import { Schema } from "effect"
import { BreakerState } from "./breaker.ts"

export const routingMethods = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const RoutingMethod = Schema.Literals(routingMethods)

export type RoutingMethod = typeof RoutingMethod.Type

export const CountryCode = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/)).pipe(
  Schema.brand("RoutingCountryCode")
)

export type CountryCode = typeof CountryCode.Type

export const RoutingPayment = Schema.Struct({
  /** A payment id or a payout id: the split hashes either the same way. */
  paymentId: Schema.String,
  amount: MoneySchema,
  method: PaymentMethodSchema,
  country: CountryCode,
  captureMode: CaptureModeSchema
})

export type RoutingPayment = typeof RoutingPayment.Type

export const routingModes = ["payment", "payout"] as const

export const RoutingMode = Schema.Literals(routingModes)

export type RoutingMode = typeof RoutingMode.Type

/**
 * What an account may send out. A payout has no capture mode and always uses
 * mobile money, so only the currency and the recipient's country narrow it.
 */
export const PayoutCapabilities = Schema.Struct({
  currencies: Schema.Array(CurrencyCodeSchema),
  countries: Schema.Array(CountryCode)
})

export type PayoutCapabilities = typeof PayoutCapabilities.Type

export const RoutingCapabilities = Schema.Struct({
  methods: Schema.Array(RoutingMethod),
  currencies: Schema.Array(CurrencyCodeSchema),
  countries: Schema.Array(CountryCode),
  captureModes: Schema.Array(CaptureModeSchema),
  payouts: Schema.optionalKey(PayoutCapabilities)
})

export type RoutingCapabilities = typeof RoutingCapabilities.Type

export const RoutingAccount = Schema.Struct({
  connectorAccountId: ConnectorAccountIdSchema,
  enabled: Schema.Boolean,
  capabilities: RoutingCapabilities,
  breaker: BreakerState,
  feeSchedule: Schema.optionalKey(FeeScheduleSchema)
})

export type RoutingAccount = typeof RoutingAccount.Type

// Bands divide minor units within one currency, which the key already carries,
// so a band only has to separate orders of magnitude.
export const amountBands = [
  "under_1e3",
  "1e3_to_1e4",
  "1e4_to_1e5",
  "1e5_to_1e6",
  "over_1e6"
] as const

export const AmountBand = Schema.Literals(amountBands)

export type AmountBand = typeof AmountBand.Type

export const RoutingKey = Schema.Struct({
  connectorAccountId: ConnectorAccountIdSchema,
  method: RoutingMethod,
  currency: CurrencyCodeSchema,
  country: CountryCode,
  amountBand: AmountBand,
  /** Absent on payment keys and on rows written before payouts existed. */
  direction: Schema.optionalKey(RoutingMode),
  /** Mobile money only. Absent on rows written before networks were learned apart. */
  network: Schema.optionalKey(MobileMoneyProviderSchema)
})

export type RoutingKey = typeof RoutingKey.Type

// The two unions are kept aligned by assignability, so a new domain payment
// method breaks this line instead of silently routing as card.
export const methodKindOf = (method: PaymentMethod): RoutingMethod => method._tag

export const amountBandOf = (amount: bigint): AmountBand => {
  const absolute = amount < 0n ? -amount : amount
  if (absolute < 1000n) {
    return "under_1e3"
  }
  if (absolute < 10_000n) {
    return "1e3_to_1e4"
  }
  if (absolute < 100_000n) {
    return "1e4_to_1e5"
  }
  if (absolute < 1_000_000n) {
    return "1e5_to_1e6"
  }
  return "over_1e6"
}

export const routingKeyOf = (
  payment: RoutingPayment,
  connectorAccountId: ConnectorAccountId,
  mode: RoutingMode = "payment"
): RoutingKey => ({
  connectorAccountId,
  method: methodKindOf(payment.method),
  currency: payment.amount.currency,
  country: payment.country,
  amountBand: amountBandOf(payment.amount.amount),
  direction: mode,
  ...(payment.method._tag === "mobile_money" ? { network: payment.method.provider } : undefined)
})

export const routingKeyId = (key: RoutingKey): string =>
  `${key.connectorAccountId}|${key.method}|${key.currency}|${key.country}|${key.amountBand}|${key.direction ?? "payment"}${key.network === undefined ? "" : `|${key.network}`}`
