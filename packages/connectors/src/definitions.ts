import { Schema } from "effect"
import { CaptureMode, CurrencyCode } from "@zepay/domain"
import { adyenDefinition } from "./adyen/index.ts"
import { checkoutDefinition } from "./checkout/index.ts"
import { fedapayDefinition } from "./fedapay/index.ts"
import { feexpayDefinition } from "./feexpay/index.ts"
import { flutterwaveDefinition } from "./flutterwave/index.ts"
import { kkiapayDefinition } from "./kkiapay/index.ts"
import { pawapayDefinition } from "./pawapay/index.ts"
import { payplusDefinition } from "./payplus/index.ts"
import { paystackDefinition } from "./paystack/index.ts"
import { simulatorDefinition } from "./simulator/index.ts"
import { stripeDefinition } from "./stripe/index.ts"
import type { ConnectorDefinition } from "./definition.ts"
import { CountryCode, PaymentMethodKind, WebhookStyle } from "./capability.ts"

export const PayoutCapabilities = Schema.Struct({
  currencies: Schema.Array(CurrencyCode),
  countries: Schema.Array(CountryCode)
})

export type PayoutCapabilities = typeof PayoutCapabilities.Type

/**
 * What a connector account can do. Routing reads this to decide eligibility,
 * the dashboard renders it, and adapters declare it once.
 */
export const ConnectorCapabilities = Schema.Struct({
  connector: Schema.String,
  methods: Schema.Array(PaymentMethodKind),
  currencies: Schema.Array(CurrencyCode),
  countries: Schema.Array(CountryCode),
  captureModes: Schema.Array(CaptureMode),
  webhook: WebhookStyle,
  partialCapture: Schema.Boolean,
  partialRefund: Schema.Boolean,
  multipleCapture: Schema.Boolean,
  voidAuthorization: Schema.Boolean,
  sync: Schema.Boolean,
  /** True only when the provider accepts a network token instead of the card. */
  networkTokens: Schema.Boolean,
  /** Present only on accounts that can send money out. */
  payouts: Schema.optionalKey(PayoutCapabilities)
})

export type ConnectorCapabilities = typeof ConnectorCapabilities.Type

/**
 * Every provider the product ships, in the order the console lists them. This
 * list is the only place a provider is named: the wire schema, the registry,
 * the console form and the mock accounts all read it.
 */
export const definitions = [
  simulatorDefinition,
  stripeDefinition,
  adyenDefinition,
  checkoutDefinition,
  paystackDefinition,
  flutterwaveDefinition,
  pawapayDefinition,
  fedapayDefinition,
  feexpayDefinition,
  payplusDefinition,
  kkiapayDefinition
] as const

export type ConnectorKind = (typeof definitions)[number]["kind"]

export const connectorKinds: ReadonlyArray<ConnectorKind> = definitions.map((definition) => definition.kind)

export const ConnectorKind = Schema.Literals(connectorKinds)

export const definitionsByKind = (
  list: ReadonlyArray<ConnectorDefinition>
): ReadonlyMap<string, ConnectorDefinition> =>
  new Map(list.map((definition): [string, ConnectorDefinition] => [definition.kind, definition]))

const byKind = definitionsByKind(definitions)

export const definitionOf = (kind: string): ConnectorDefinition | undefined => byKind.get(kind)

/** The schema a decoded connector name uses, built from a definitions list. */
export const kindSchemaOf = (list: ReadonlyArray<ConnectorDefinition>) =>
  Schema.Literals(list.map((definition) => definition.kind))
