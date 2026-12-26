import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  PaymentId as PaymentIdSchema,
  PaymentMethod as PaymentMethodSchema,
  currencyCodes,
  makeMoney
} from "@zepay/domain"
import type {
  CaptureMode,
  ConnectorAccountId,
  CurrencyCode,
  FeeSchedule,
  Money,
  PaymentId,
  PaymentMethod,
  Timestamp
} from "@zepay/domain"
import { DateTime, Schema } from "effect"
import { closedBreaker } from "../../src/routing/breaker.ts"
import type { BreakerState } from "../../src/routing/breaker.ts"
import { RoutingConfig as RoutingConfigSchema } from "../../src/routing/config.ts"
import type { RoutingConfig } from "../../src/routing/config.ts"
import { CountryCode, routingMethods } from "../../src/routing/model.ts"
import type { RoutingAccount, RoutingMethod, RoutingPayment } from "../../src/routing/model.ts"

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const baseBody = "01ARZ3NDEKTSV4RRFFQ69G"

const suffix = (value: number): string => {
  let rest = value
  let encoded = ""
  for (let index = 0; index < 4; index += 1) {
    encoded = crockford.charAt(rest % 32) + encoded
    rest = Math.floor(rest / 32)
  }
  return encoded
}

export const paymentIdAt = (index: number): PaymentId =>
  Schema.decodeSync(PaymentIdSchema)(`pay_${baseBody}${suffix(index)}`)

export const connectorAccountIdAt = (index: number): ConnectorAccountId =>
  Schema.decodeSync(ConnectorAccountIdSchema)(`ca_${baseBody}${suffix(index)}`)

export const config = (input: unknown): RoutingConfig =>
  Schema.decodeUnknownSync(RoutingConfigSchema, { onExcessProperty: "error" })(input)

export const at = (millis: number): Timestamp => DateTime.fromDateUnsafe(new Date(millis))

export const country = (code: string) => Schema.decodeSync(CountryCode)(code)

export const cardMethod: PaymentMethod = Schema.decodeSync(PaymentMethodSchema)({
  _tag: "card",
  token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV"
})

export interface PaymentOptions {
  readonly paymentId?: PaymentId
  readonly amount?: Money
  readonly method?: PaymentMethod
  readonly country?: CountryCode
  readonly captureMode?: CaptureMode
}

export const payment = (options: PaymentOptions = {}): RoutingPayment => ({
  paymentId: options.paymentId ?? paymentIdAt(0),
  amount: options.amount ?? makeMoney(10_000n, "NGN"),
  method: options.method ?? cardMethod,
  country: options.country ?? country("NG"),
  captureMode: options.captureMode ?? "automatic"
})

export interface AccountOptions {
  readonly connectorAccountId?: ConnectorAccountId
  readonly methods?: ReadonlyArray<RoutingMethod>
  readonly currencies?: ReadonlyArray<CurrencyCode>
  readonly countries?: ReadonlyArray<CountryCode>
  readonly captureModes?: ReadonlyArray<CaptureMode>
  readonly enabled?: boolean
  readonly breaker?: BreakerState
  readonly feeSchedule?: FeeSchedule
}

export const account = (options: AccountOptions = {}): RoutingAccount => ({
  connectorAccountId: options.connectorAccountId ?? connectorAccountIdAt(0),
  enabled: options.enabled ?? true,
  capabilities: {
    methods: options.methods ?? routingMethods,
    currencies: options.currencies ?? currencyCodes,
    countries: options.countries ?? [country("NG"), country("GH"), country("KE")],
    captureModes: options.captureModes ?? ["automatic", "manual"]
  },
  breaker: options.breaker ?? closedBreaker,
  ...(options.feeSchedule === undefined ? undefined : { feeSchedule: options.feeSchedule })
})

export const mobileMoneyMethod = (phoneNumber: string): PaymentMethod =>
  Schema.decodeSync(PaymentMethodSchema)({ _tag: "mobile_money", provider: "mtn", phoneNumber })
