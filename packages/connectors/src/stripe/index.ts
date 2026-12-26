import { Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import { HttpClientRequest } from "effect/http"
import { ConnectorAuthFailed, ConnectorDeclined, ConnectorInvalidRequest } from "@zepay/domain"
import type { CaptureMode, ConnectorError, CurrencyCode, PaymentMethod } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf, modeByStart, decodeConfig } from "../definition.ts"
import type { ConnectorCredentialField, ConnectorDefinition } from "../definition.ts"
import { connectorReference, countryCode } from "../primitives.ts"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureRequest,
  CaptureResult,
  ConnectorCapabilities,
  RefundRequest,
  RefundResult,
  RefundSyncStatus,
  SyncRefundRequest,
  SyncRequest,
  SyncResult,
  VoidRequest,
  VoidResult,
  WebhookEvent,
  WebhookRequest
} from "../protocol.ts"
import { StripeConfig, stripeApiBase, stripeDefaults } from "./config.ts"
import { apiErrorOf } from "./errors.ts"
import { isSuccess, requestBody, unexpectedOf } from "./http.ts"
import type { StripeResponse } from "./http.ts"
import { StripePaymentIntent, StripeRefund } from "./schemas.ts"
import type { StripeRefund as StripeRefundValue } from "./schemas.ts"
import {
  currencyOfStripe,
  feeOf,
  moneyOf,
  redirectOf,
  refundDeclinedOf,
  refundSyncStatusOf,
  syncStatusOf
} from "./state.ts"
import { parseStripeWebhook, verifyStripeWebhook } from "./webhook.ts"

const unreachable = (value: never): never => value

const stripeCountries = [
  "AU",
  "AT",
  "BE",
  "BR",
  "BG",
  "CA",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GI",
  "GR",
  "HK",
  "HU",
  "IE",
  "IT",
  "JP",
  "LV",
  "LI",
  "LT",
  "LU",
  "MY",
  "MT",
  "MX",
  "NL",
  "NZ",
  "NO",
  "PL",
  "PT",
  "RO",
  "SG",
  "SK",
  "SI",
  "ZA",
  "ES",
  "SE",
  "CH",
  "TH",
  "AE",
  "GB",
  "US"
].map(countryCode)

/**
 * Card payments in the currencies Stripe documents as presentment currencies
 * for the markets Zepay targets. Multicapture stays false because the adapter
 * always asks for a final capture.
 */
const capabilities: ConnectorCapabilities = {
  connector: "stripe",
  methods: ["card"],
  currencies: ["USD", "EUR", "GBP", "JPY", "ZAR"] satisfies ReadonlyArray<CurrencyCode>,
  countries: stripeCountries,
  captureModes: ["automatic", "manual"],
  webhook: "hmac_sha256",
  partialCapture: true,
  partialRefund: true,
  multipleCapture: false,
  voidAuthorization: true,
  sync: true,
  networkTokens: false
}

const stripeRefundReasons = new Set(["duplicate", "fraudulent", "requested_by_customer"])

const captureMethodOf = (mode: CaptureMode): string => (mode === "manual" ? "manual" : "automatic")

const cardTokenOf = (method: PaymentMethod): Option.Option<string> => {
  switch (method._tag) {
    case "card":
      return Option.some(method.token)
    case "mobile_money":
    case "bank_transfer":
    case "wallet_redirect":
      return Option.none()
    default:
      return unreachable(method)
  }
}

const refundMetadataOf = (request: RefundRequest): Record<string, string> =>
  request.reason === undefined
    ? { zepay_refund_id: request.refundId }
    : { zepay_refund_id: request.refundId, zepay_reason: request.reason }

const authorizedPost = (
  config: StripeConfig,
  url: string,
  idempotencyKey: string
): HttpClientRequest.HttpClientRequest =>
  HttpClientRequest.post(url).pipe(
    HttpClientRequest.setHeader("authorization", `Bearer ${config.secretKey}`),
    HttpClientRequest.setHeader("idempotency-key", idempotencyKey)
  )

const authorizedGet = (config: StripeConfig, url: string): HttpClientRequest.HttpClientRequest =>
  HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader("authorization", `Bearer ${config.secretKey}`))

const decodePaymentIntent = (body: string): Option.Option<StripePaymentIntent> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(StripePaymentIntent))(body)

const decodeRefund = (body: string): Option.Option<StripeRefundValue> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(StripeRefund))(body)

const authorizeResultOf = (
  intent: StripePaymentIntent,
  response: StripeResponse
): Effect.Effect<AuthorizeResult, ConnectorError> =>
  Effect.gen(function*() {
    const currency = currencyOfStripe(intent.currency)
    if (currency === undefined) {
      return yield* unexpectedOf(response)
    }
    const amount = moneyOf(intent.amount, currency)
    const reference = connectorReference(intent.id)
    switch (intent.status) {
      case "requires_capture":
        return { _tag: "authorized", reference, amount, rawStatus: intent.status }
      case "processing":
        return { _tag: "authorized", reference, amount, rawStatus: intent.status, pending: true }
      case "succeeded":
        return { _tag: "authorized", reference, amount, rawStatus: intent.status, captured: true }
      case "requires_action": {
        const nextAction = redirectOf(intent)
        if (Option.isNone(nextAction)) {
          return yield* unexpectedOf(response)
        }
        return { _tag: "requires_action", reference, amount, nextAction: nextAction.value, rawStatus: intent.status }
      }
      case "requires_payment_method":
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod" })
      case "requires_confirmation":
        return yield* new ConnectorInvalidRequest({ field: "confirm" })
      case "canceled":
        return yield* new ConnectorDeclined({
          declineCode: "generic_decline",
          rawCode: "canceled",
          rawMessage: "Stripe canceled the payment intent"
        })
      default:
        return unreachable(intent.status)
    }
  })

/**
 * One Stripe account behind one secret key. Every outbound POST carries the
 * caller's idempotency key, so a retried authorize or refund cannot create a
 * second charge. The config is re-decoded here so an empty key coming from
 * untyped environment JSON fails when the layer is built, not on first charge.
 */
export const makeStripeConnector = Effect.fn("makeStripeConnector")(function*(
  config: StripeConfig
): Effect.fn.Return<ConnectorShape> {
  const settings = yield* Schema.decodeUnknownEffect(StripeConfig)(config).pipe(Effect.orDie)

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const paymentMethod = cardTokenOf(request.paymentMethod)
      if (Option.isNone(paymentMethod)) {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod" })
      }
      const httpRequest = authorizedPost(settings, `${stripeApiBase}/payment_intents`, request.idempotencyKey).pipe(
        HttpClientRequest.bodyUrlParams({
          amount: request.amount.amount,
          currency: request.amount.currency.toLowerCase(),
          capture_method: captureMethodOf(request.captureMode),
          payment_method: paymentMethod.value,
          confirm: "true",
          description: request.description,
          return_url: request.returnUrl,
          metadata: request.metadata
        })
      )
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "reference")
      }
      const decoded = decodePaymentIntent(response.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(response)
      }
      return yield* authorizeResultOf(decoded.value, response)
    })

  const capture = (
    request: CaptureRequest
  ): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const httpRequest = authorizedPost(
        settings,
        `${stripeApiBase}/payment_intents/${request.reference}/capture`,
        request.idempotencyKey
      ).pipe(HttpClientRequest.bodyUrlParams({ amount_to_capture: request.amount.amount }))
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "reference")
      }
      const decoded = decodePaymentIntent(response.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(response)
      }
      const intent = decoded.value
      const currency = currencyOfStripe(intent.currency)
      if (currency === undefined || intent.status !== "succeeded" || currency !== request.amount.currency) {
        return yield* unexpectedOf(response)
      }
      return {
        _tag: "captured",
        reference: connectorReference(intent.id),
        amount: moneyOf(intent.amount_received, currency),
        rawStatus: intent.status
      }
    })

  const voidAuthorization = (
    request: VoidRequest
  ): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const httpRequest = authorizedPost(
        settings,
        `${stripeApiBase}/payment_intents/${request.reference}/cancel`,
        request.idempotencyKey
      )
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "reference")
      }
      const decoded = decodePaymentIntent(response.body)
      if (Option.isNone(decoded) || decoded.value.status !== "canceled") {
        return yield* unexpectedOf(response)
      }
      return { _tag: "voided", reference: connectorReference(decoded.value.id), rawStatus: decoded.value.status }
    })

  const refund = (
    request: RefundRequest
  ): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reason = request.reason !== undefined && stripeRefundReasons.has(request.reason) ? request.reason : undefined
      const httpRequest = authorizedPost(settings, `${stripeApiBase}/refunds`, request.idempotencyKey).pipe(
        HttpClientRequest.bodyUrlParams({
          payment_intent: request.reference,
          amount: request.amount.amount,
          reason,
          metadata: refundMetadataOf(request)
        })
      )
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "reference")
      }
      const decoded = decodeRefund(response.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(response)
      }
      const value = decoded.value
      const currency = currencyOfStripe(value.currency)
      const paymentReference = value.payment_intent
      if (
        currency === undefined ||
        currency !== request.amount.currency ||
        paymentReference === undefined ||
        paymentReference === null ||
        paymentReference !== request.reference
      ) {
        return yield* unexpectedOf(response)
      }
      if (value.status === "failed" || value.status === "canceled") {
        return yield* refundDeclinedOf(value)
      }
      return {
        _tag: "refunded",
        reference: connectorReference(paymentReference),
        refundReference: connectorReference(value.id),
        amount: moneyOf(value.amount, currency),
        rawStatus: value.status ?? "pending"
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const httpRequest = authorizedGet(
        settings,
        `${stripeApiBase}/payment_intents/${request.reference}?expand[]=balance_transaction`
      )
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "reference")
      }
      const decoded = decodePaymentIntent(response.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(response)
      }
      const currency = currencyOfStripe(decoded.value.currency)
      if (currency === undefined) {
        return yield* unexpectedOf(response)
      }
      const fee = feeOf(decoded.value)
      return {
        reference: connectorReference(decoded.value.id),
        status: syncStatusOf(decoded.value, currency),
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const httpRequest = authorizedGet(settings, `${stripeApiBase}/refunds/${request.refundReference}`)
      const response = yield* requestBody(settings.timeoutMs, httpRequest)
      if (!isSuccess(response.status)) {
        return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "refundReference")
      }
      const decoded = decodeRefund(response.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(response)
      }
      const value = decoded.value
      const currency = currencyOfStripe(value.currency)
      if (currency === undefined) {
        return yield* unexpectedOf(response)
      }
      if (value.payment_intent !== undefined && value.payment_intent !== null && value.payment_intent !== request.reference) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      return refundSyncStatusOf(value, currency)
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyStripeWebhook(settings, request)

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    parseStripeWebhook(settings, request)

  const checkKeys = Effect.gen(function*() {
    const response = yield* requestBody(settings.timeoutMs, authorizedGet(settings, `${stripeApiBase}/balance`))
    if (response.status === 401 || response.status === 403) {
      return yield* new ConnectorAuthFailed()
    }
    if (!isSuccess(response.status)) {
      return yield* apiErrorOf(response.status, response.body, response.retryAfterMs, "balance")
    }
  })

  return {
    checkKeys: Option.some(checkKeys),
    capabilities,
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    verifyWebhook,
    parseWebhook
  }
})

export const makeStripeLayer = (config: StripeConfig): Layer.Layer<Connector> =>
  Layer.effect(Connector, makeStripeConnector(config))

const stripeCredentialFields = [
  {
    name: "secretKey",
    key: "api-key",
    label: "Secret key",
    placeholder: "Paste the Stripe secret key",
    secret: true,
    optional: false
  },
  {
    name: "webhookSecret",
    key: "webhook-secret",
    label: "Webhook secret",
    placeholder: "Paste the Stripe webhook secret",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

// stripeDefaults only carry the knobs a merchant should not have to repeat; the
// secret fields still have to come from the account.
const stripeConfigOf = (credentials: Readonly<Record<string, string>>) => ({
  ...stripeDefaults,
  ...credentials,
  timeoutMs: Number(credentials.timeoutMs ?? stripeDefaults.timeoutMs),
  webhookToleranceSeconds: Number(
    credentials.webhookToleranceSeconds ?? stripeDefaults.webhookToleranceSeconds
  )
})

export const stripeDefinition = {
  kind: "stripe",
  label: "Stripe",
  logo: "stripe",
  credentials: credentialSchemaOf(stripeCredentialFields),
  credentialFields: stripeCredentialFields,
  keysMode: modeByStart(/^[sr]k_test_/u, /^[sr]k_live_/u),
  capabilities,
  make: (credentials) =>
    Effect.flatMap(decodeConfig(StripeConfig, stripeConfigOf(credentials)), (config) =>
      makeStripeConnector(config)
    )
} satisfies ConnectorDefinition

export { StripeConfig, stripeDefaults, stripeApiBase } from "./config.ts"
export { stripeDeclineTable, declineCodeOf, defaultDeclineCode } from "./declines.ts"
export { signStripeWebhook, stripeSignatureHeader } from "./webhook.ts"
