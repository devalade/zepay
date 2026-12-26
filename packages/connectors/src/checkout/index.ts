import { Duration, Effect, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { Headers, HttpClientError } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse,
  currencyCodes,
  makeMoney
} from "@zepay/domain"
import type { ConnectorError, CurrencyCode, Money, NextAction } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf, decodeConfig } from "../definition.ts"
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
import { checkoutConfig, isCheckoutSandbox, merchantPrefixOf } from "./config.ts"
import type { CheckoutConfig, CheckoutConfigInput } from "./config.ts"
import { CkoActionAccepted, CkoApiError, CkoPayment, CkoPaymentActions } from "./schemas.ts"
import { declineDetails, paymentStatusOf, refundStatusOf } from "./status.ts"
import { parseCheckoutWebhook, verifyCheckoutWebhook } from "./webhook.ts"

const capabilities: ConnectorCapabilities = {
  connector: "checkout",
  methods: ["card"],
  currencies: currencyCodes.filter((code) => code !== "GHS"),
  countries: ["NG", "KE", "ZA", "BJ", "SN", "CI", "CM", "FR", "GB", "US", "JP", "KW"].map(countryCode),
  captureModes: ["automatic", "manual"],
  webhook: "hmac_sha256",
  partialCapture: true,
  partialRefund: true,
  multipleCapture: true,
  voidAuthorization: true,
  sync: true,
  networkTokens: false
}

interface Exchange {
  readonly status: number
  readonly headers: Headers.Headers
  readonly body: string
}

const unreachable = (value: never): never => value

const named = (cause: unknown): string | null =>
  typeof cause === "object" && cause !== null && "name" in cause && typeof cause.name === "string"
    ? cause.name
    : null

const transportFailure = (error: HttpClientError.HttpClientError): ConnectorError => {
  const reason = error.reason
  switch (reason._tag) {
    case "TransportError": {
      const name = named(reason.cause)
      return name === "AbortError" || name === "TimeoutError"
        ? new ConnectorTimeout()
        : new ConnectorUnavailable({ status: 503 })
    }
    case "EncodeError":
      return new ConnectorInvalidRequest({ field: "body" })
    case "InvalidUrlError":
      return new ConnectorInvalidRequest({ field: "url" })
    case "StatusCodeError":
    case "DecodeError":
    case "EmptyBodyError":
      return new ConnectorUnexpectedResponse({ status: reason.response.status, bodySnippet: reason.message })
    default:
      return unreachable(reason)
  }
}

const defaultRetryAfterMs = 1000

/** A 429 without a usable `Retry-After` still has to pace, so it takes the wave default of one second. */
const retryAfterMs = (headers: Headers.Headers): number => {
  const value = headers["retry-after"]
  if (value === undefined) {
    return defaultRetryAfterMs
  }
  const seconds = Number(value)
  return Number.isFinite(seconds) ? Math.round(Math.max(seconds, 0) * 1000) : defaultRetryAfterMs
}

const apiErrorOf = (body: string): CkoApiError | null => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoApiError))(body)
  return Option.isNone(decoded) ? null : decoded.value
}

const declineOf = (responseCode: string | undefined, responseSummary: string | undefined): ConnectorDeclined =>
  new ConnectorDeclined(declineDetails(responseCode, responseSummary))

const paymentDeclineOf = (body: string): ConnectorDeclined => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoPayment))(body)
  return Option.isNone(decoded)
    ? new ConnectorDeclined({ declineCode: "generic_decline", rawCode: "402", rawMessage: "Payment required" })
    : declineOf(decoded.value.response_code, decoded.value.response_summary)
}

const failureOf = (result: Exchange): ConnectorError | null => {
  const status = result.status
  if (status >= 200 && status < 300) {
    return null
  }
  if (status === 401 || status === 403) {
    return new ConnectorAuthFailed()
  }
  if (status === 429) {
    return new ConnectorRateLimited({ retryAfterMs: retryAfterMs(result.headers) })
  }
  if (status >= 500) {
    return new ConnectorUnavailable({ status })
  }
  if (status === 402) {
    return paymentDeclineOf(result.body)
  }
  const code = apiErrorOf(result.body)?.error_codes?.[0]
  return code === undefined ? new ConnectorInvalidRequest({}) : new ConnectorInvalidRequest({ field: code })
}

const unexpectedOf = (result: Exchange): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: result.status, bodySnippet: result.body.slice(0, 200) })

const moneyOf = (amount: number | undefined, currency: CurrencyCode, fallback: Money): Money =>
  amount === undefined ? fallback : makeMoney(BigInt(amount), currency)

export const makeCheckoutConnector = (input: CheckoutConfigInput): ConnectorShape => {
  const config: CheckoutConfig = checkoutConfig(input)

  const send = (
    request: HttpClientRequest.HttpClientRequest
  ): Effect.Effect<Exchange, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      const response = yield* client.execute(request).pipe(
        Effect.mapError(transportFailure),
        Effect.timeoutOrElse({
          duration: Duration.millis(config.timeoutMs),
          orElse: () => Effect.fail(new ConnectorTimeout())
        })
      )
      const body = yield* response.text.pipe(Effect.mapError(transportFailure))
      return { status: response.status, headers: response.headers, body }
    })

  const post = (path: string, body: unknown, idempotencyKey: string): HttpClientRequest.HttpClientRequest =>
    HttpClientRequest.post(`${config.baseUrl}${path}`).pipe(
      HttpClientRequest.setHeaders({
        authorization: `Bearer ${config.secretKey}`,
        accept: "application/json",
        "cko-idempotency-key": idempotencyKey
      }),
      HttpClientRequest.bodyText(JSON.stringify(body), "application/json")
    )

  const get = (path: string): HttpClientRequest.HttpClientRequest =>
    HttpClientRequest.get(`${config.baseUrl}${path}`).pipe(
      HttpClientRequest.setHeaders({
        authorization: `Bearer ${config.secretKey}`,
        accept: "application/json"
      })
    )

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      switch (request.paymentMethod._tag) {
        case "card":
          break
        case "mobile_money":
        case "bank_transfer":
        case "wallet_redirect":
          return yield* new ConnectorInvalidRequest({ field: "paymentMethod" })
      }
      const body = {
        source: { type: "token", token: request.paymentMethod.token },
        amount: Number(request.amount.amount),
        currency: request.amount.currency,
        reference: request.paymentId,
        capture: request.captureMode === "automatic",
        metadata: request.metadata,
        description: request.description
      }
      const result = yield* send(post("/payments", body, request.idempotencyKey))
      const failure = failureOf(result)
      if (failure !== null) {
        return yield* failure
      }
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoPayment))(result.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(result)
      }
      const payment = decoded.value
      const reference = connectorReference(payment.id)
      switch (payment.status) {
        case "Captured":
          return {
            _tag: "authorized",
            reference,
            amount: moneyOf(payment.amount, payment.currency ?? request.amount.currency, request.amount),
            rawStatus: payment.status,
            captured: true
          }
        case "Authorized":
          return {
            _tag: "authorized",
            reference,
            amount: moneyOf(payment.amount, payment.currency ?? request.amount.currency, request.amount),
            rawStatus: payment.status
          }
        case "Card Verified":
          return {
            _tag: "authorized",
            reference,
            amount: makeMoney(0n, payment.currency ?? request.amount.currency),
            rawStatus: payment.status
          }
        case "Pending": {
          const url = payment._links?.redirect?.href
          if (url === undefined) {
            return {
              _tag: "authorized",
              reference,
              amount: moneyOf(payment.amount, payment.currency ?? request.amount.currency, request.amount),
              rawStatus: payment.status,
              pending: true
            }
          }
          const nextAction: NextAction =
            request.returnUrl === undefined
              ? { _tag: "redirect_to_url", url }
              : { _tag: "redirect_to_url", url, returnUrl: request.returnUrl }
          return {
            _tag: "requires_action",
            reference,
            amount: moneyOf(payment.amount, payment.currency ?? request.amount.currency, request.amount),
            nextAction,
            rawStatus: payment.status
          }
        }
        case "Declined":
          return yield* declineOf(payment.response_code, payment.response_summary)
        default:
          return yield* unexpectedOf(result)
      }
    })

  const capture = (
    request: CaptureRequest
  ): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const result = yield* send(
        post(
          `/payments/${encodeURIComponent(request.reference)}/captures`,
          { amount: Number(request.amount.amount), reference: request.paymentId },
          request.idempotencyKey
        )
      )
      const failure = failureOf(result)
      if (failure !== null) {
        return yield* failure
      }
      return { _tag: "captured", reference: request.reference, amount: request.amount, rawStatus: "Accepted" }
    })

  const voidAuthorization = (
    request: VoidRequest
  ): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const result = yield* send(
        post(
          `/payments/${encodeURIComponent(request.reference)}/voids`,
          { reference: request.paymentId },
          request.idempotencyKey
        )
      )
      const failure = failureOf(result)
      if (failure !== null) {
        return yield* failure
      }
      return { _tag: "voided", reference: request.reference, rawStatus: "Accepted" }
    })

  const refund = (
    request: RefundRequest
  ): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const result = yield* send(
        post(
          `/payments/${encodeURIComponent(request.reference)}/refunds`,
          { amount: Number(request.amount.amount), reference: request.paymentId },
          request.idempotencyKey
        )
      )
      const failure = failureOf(result)
      if (failure !== null) {
        return yield* failure
      }
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoActionAccepted))(result.body)
      if (Option.isNone(decoded) || decoded.value.action_id === undefined) {
        return yield* unexpectedOf(result)
      }
      return {
        _tag: "refunded",
        reference: request.reference,
        refundReference: connectorReference(decoded.value.action_id),
        amount: request.amount,
        rawStatus: "Accepted"
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const result = yield* send(get(`/payments/${encodeURIComponent(request.reference)}`))
      const failure = failureOf(result)
      if (failure !== null) {
        return yield* failure
      }
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoPayment))(result.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(result)
      }
      const status = paymentStatusOf(decoded.value)
      if (status === null) {
        return yield* unexpectedOf(result)
      }
      return { reference: request.reference, status }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const actions = yield* send(get(`/payments/${encodeURIComponent(request.reference)}/actions`))
      const failure = failureOf(actions)
      if (failure !== null) {
        return yield* failure
      }
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoPaymentActions))(actions.body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedOf(actions)
      }
      const action = decoded.value.find(
        (candidate) => candidate.id === request.refundReference && candidate.type.toLowerCase() === "refund"
      )
      if (action === undefined) {
        return yield* new ConnectorInvalidRequest({ field: "refundReference" })
      }
      if (action.approved === undefined) {
        return { _tag: "pending", rawStatus: action.response_summary ?? "Pending" }
      }
      if (!action.approved) {
        const status = refundStatusOf(action, undefined)
        if (status === null) {
          return yield* unexpectedOf(actions)
        }
        return status
      }
      const paymentResult = yield* send(get(`/payments/${encodeURIComponent(request.reference)}`))
      const paymentFailure = failureOf(paymentResult)
      if (paymentFailure !== null) {
        return yield* paymentFailure
      }
      const payment = Schema.decodeUnknownOption(Schema.fromJsonString(CkoPayment))(paymentResult.body)
      if (Option.isNone(payment) || payment.value.currency === undefined) {
        return yield* unexpectedOf(paymentResult)
      }
      const status = refundStatusOf(action, payment.value.currency)
      if (status === null) {
        return yield* unexpectedOf(paymentResult)
      }
      return status
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyCheckoutWebhook(config.webhookSecret, request)
      ? Effect.void
      : Effect.fail(new ConnectorAuthFailed())

  const parseWebhook = (
    request: WebhookRequest
  ): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    parseCheckoutWebhook(config.webhookSecret, request)

  // The payment list needs the same access as reading a payment back. A 404 only
  // says that no payment has this reference.
  const checkKeys = Effect.flatMap(send(get("/payments?reference=zepay-key-check&limit=1")), (result) => {
    const failure = result.status === 404 ? null : failureOf(result)
    return failure === null ? Effect.void : Effect.fail(failure)
  })

  const shape: ConnectorShape = {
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
  return shape
}

export const makeCheckoutLayer = (input: CheckoutConfigInput): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makeCheckoutConnector(input))

const clientIdCheck = Schema.makeFilter((value: string) =>
  value.trim() === "" || merchantPrefixOf(value) !== undefined
    ? undefined
    : "this is not a Checkout.com client ID, which starts with cli_"
)

const CheckoutCredentials = Schema.Struct({
  secretKey: Schema.NonEmptyString,
  webhookSecret: Schema.NonEmptyString,
  clientId: Schema.optionalKey(Schema.String.pipe(Schema.check(clientIdCheck))),
  baseUrl: Schema.optionalKey(Schema.String)
})

const checkoutCredentialFields = [
  {
    name: "secretKey",
    key: "api-key",
    label: "Secret key",
    placeholder: "Paste the Checkout.com secret key",
    secret: true,
    optional: false
  },
  {
    name: "clientId",
    key: "client-id",
    label: "Client ID",
    placeholder: "cli_…",
    hint: "In your Checkout.com dashboard: Settings, Account structure.",
    problemOf: (value) => (merchantPrefixOf(value) === undefined ? "It starts with cli_." : undefined),
    secret: false,
    optional: false,
    newAccounts: true
  },
  {
    name: "webhookSecret",
    key: "webhook-secret",
    label: "Webhook secret",
    placeholder: "Paste the Checkout.com webhook secret",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const checkoutDefinition = {
  kind: "checkout",
  label: "Checkout.com",
  logo: "checkout",
  credentials: credentialSchemaOf(checkoutCredentialFields),
  credentialFields: checkoutCredentialFields,
  isSandbox: ({ secretKey = "", clientId = "", baseUrl }) =>
    isCheckoutSandbox({ secretKey, webhookSecret: "", clientId, ...(baseUrl === undefined ? undefined : { baseUrl }) }),
  capabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(CheckoutCredentials, credentials), (config) => makeCheckoutConnector(config))
} satisfies ConnectorDefinition

export type { CheckoutConfig, CheckoutConfigInput } from "./config.ts"
export { checkoutConfig, checkoutSandboxBaseUrl } from "./config.ts"
export { checkoutDeclineTable, declineCodeFor } from "./declines.ts"
export type { CheckoutDeclineRow } from "./declines.ts"
export { checkoutSignatureHeader, checkoutWebhookSignature, verifyCheckoutWebhook } from "./webhook.ts"
