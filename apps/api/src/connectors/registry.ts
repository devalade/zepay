import { Effect, Schema, SchemaIssue } from "effect"
import type { ConnectorName } from "@zepay/api-spec"
import type { ValidationIssue } from "@zepay/domain"
import { DeclineCode, ValidationFailed } from "@zepay/domain"
import {
  adyen,
  checkout,
  fedapay,
  feexpay,
  flutterwave,
  kkiapay,
  pawapay,
  payplus,
  paystack,
  stripe,
  makeSimulatorConnector,
  simulatorDefaults
} from "@zepay/connectors"
import type { SimulatorConfig } from "@zepay/connectors"
import type { ConnectorCapabilities, ConnectorShape } from "@zepay/connectors"
import { PayoutFailureCode } from "@zepay/connectors"

const standardIssues = SchemaIssue.makeFormatterStandardSchemaV1()

type IssuePathSegment = PropertyKey | { readonly key: PropertyKey }

const segmentName = (segment: IssuePathSegment): string =>
  typeof segment === "object" ? String(segment.key) : String(segment)

const toValidationIssue = (
  path: ReadonlyArray<IssuePathSegment> | undefined,
  message: string
): ValidationIssue => ({
  path: (path ?? []).map(segmentName),
  message
})

const toValidationFailed = (error: Schema.SchemaError): ValidationFailed => {
  const [firstIssue, ...rest] = standardIssues(error.issue).issues
  if (firstIssue === undefined) {
    return new ValidationFailed({ issues: [{ path: ["credentials"], message: "credentials failed to decode" }] })
  }
  return new ValidationFailed({
    issues: [
      toValidationIssue(firstIssue.path, firstIssue.message),
      ...rest.map((issue) => toValidationIssue(issue.path, issue.message))
    ]
  })
}

const decodeConfig = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  input: unknown
): Effect.Effect<S["Type"], ValidationFailed> =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(toValidationFailed))

const CheckoutCredentials = Schema.Struct({
  secretKey: Schema.NonEmptyString,
  webhookSecret: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const FlutterwaveCredentials = Schema.Struct({
  secretKey: Schema.NonEmptyString,
  webhookSecretHash: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const PawapayCredentials = Schema.Struct({
  apiToken: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const FedapayCredentials = Schema.Struct({
  secretKey: Schema.NonEmptyString,
  webhookSecret: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const FeexpayCredentials = Schema.Struct({
  apiKey: Schema.NonEmptyString,
  shopId: Schema.NonEmptyString,
  webhookSecret: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const PayplusCredentials = Schema.Struct({
  apiKey: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const KkiapayCredentials = Schema.Struct({
  publicKey: Schema.NonEmptyString,
  privateKey: Schema.NonEmptyString,
  secretKey: Schema.NonEmptyString,
  webhookSecret: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

// stripeDefaults and adyenDefaults only carry the knobs a merchant should not
// have to repeat; the secret fields still have to come from the account.
const stripes = (credentials: Readonly<Record<string, string>>) => ({
  ...stripe.stripeDefaults,
  ...credentials,
  timeoutMs: Number(credentials.timeoutMs ?? stripe.stripeDefaults.timeoutMs),
  webhookToleranceSeconds: Number(
    credentials.webhookToleranceSeconds ?? stripe.stripeDefaults.webhookToleranceSeconds
  )
})

const adyens = (credentials: Readonly<Record<string, string>>) => ({
  ...adyen.adyenDefaults,
  ...credentials,
  timeoutMs: Number(credentials.timeoutMs ?? adyen.adyenDefaults.timeoutMs)
})

// The simulator is the one connector whose behaviour a test can configure
// through its credential record: `failureRate` of 1 turns every call into an
// availability failure, which is how a cascade test produces a real outage.
const simulatorConfig = (credentials: Readonly<Record<string, string>>): SimulatorConfig => ({
  ...simulatorDefaults,
  chaos: {
    ...simulatorDefaults.chaos,
    failureRate:
      credentials.failureRate === undefined ? simulatorDefaults.chaos.failureRate : Number(credentials.failureRate)
  },
  ...(credentials.payoutRejection === undefined
    ? undefined
    : { payoutRejection: Schema.decodeUnknownSync(PayoutFailureCode)(credentials.payoutRejection) }),
  ...(credentials.payoutSettleMs === undefined
    ? undefined
    : { payoutSettleMs: Number(credentials.payoutSettleMs) }),
  ...(credentials.declineCode === undefined
    ? undefined
    : { declineCode: Schema.decodeUnknownSync(DeclineCode)(credentials.declineCode) }),
  ...(credentials.declineTimes === undefined
    ? undefined
    : { declineTimes: Number(credentials.declineTimes) }),
  ...(credentials.networkTokens === undefined
    ? undefined
    : { networkTokens: credentials.networkTokens === "true" })
})

export const connectorOf = Effect.fn("connectorOf")(function* (
  kind: ConnectorName,
  credentials: Readonly<Record<string, string>>
): Effect.fn.Return<ConnectorShape, ValidationFailed> {
  switch (kind) {
    case "simulator":
      return yield* makeSimulatorConnector(simulatorConfig(credentials))
    case "stripe":
      return yield* stripe.makeStripeConnector(yield* decodeConfig(stripe.StripeConfig, stripes(credentials)))
    case "adyen":
      return yield* adyen.makeAdyenConnector(yield* decodeConfig(adyen.AdyenConfig, adyens(credentials)))
    case "checkout":
      return checkout.makeCheckoutConnector(yield* decodeConfig(CheckoutCredentials, credentials))
    case "paystack":
      return paystack.makePaystackConnector(yield* decodeConfig(paystack.PaystackConfig, credentials))
    case "flutterwave":
      return flutterwave.makeFlutterwaveConnector(
        yield* decodeConfig(FlutterwaveCredentials, credentials)
      )
    case "pawapay":
      return pawapay.makePawapayConnector(yield* decodeConfig(PawapayCredentials, credentials))
    case "fedapay":
      return fedapay.makeFedapayConnector(yield* decodeConfig(FedapayCredentials, credentials))
    case "feexpay":
      return feexpay.makeFeexpayConnector(yield* decodeConfig(FeexpayCredentials, credentials))
    case "payplus":
      return payplus.makePayplusConnector(yield* decodeConfig(PayplusCredentials, credentials))
    case "kkiapay":
      return kkiapay.makeKkiapayConnector(yield* decodeConfig(KkiapayCredentials, credentials))
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
})

export const capabilitiesOf = Effect.fn("capabilitiesOf")(function* (
  kind: ConnectorName,
  credentials: Readonly<Record<string, string>>
): Effect.fn.Return<ConnectorCapabilities, ValidationFailed> {
  const connector = yield* connectorOf(kind, credentials)
  return connector.capabilities
})
