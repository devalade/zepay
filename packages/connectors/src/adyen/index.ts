import { Effect, HashMap, Layer, Option, Ref, Schema } from "effect"
import type { Types } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { HttpClientError } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse,
  currencyCodes
} from "@zepay/domain"
import type { ConnectorError, Money, NextAction, PaymentMethod } from "@zepay/domain"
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
  ConnectorReference,
  ConnectorSyncStatus,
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
import { AdyenConfig, adyenDefaults, adyenPrefixOf, adyenSandboxBaseUrl, baseUrlOf } from "./config.ts"
import { declineCodeOf } from "./declines.ts"
import type { AdyenDeclineInput } from "./declines.ts"
import {
  AdyenCancelRequest,
  AdyenCaptureRequest,
  AdyenModificationResponse,
  AdyenPaymentRequest,
  AdyenPaymentResponse,
  AdyenRefundRequest,
  AdyenServiceError
} from "./wire.ts"
import type { AdyenAmount, AdyenPaymentMethod } from "./wire.ts"
import {
  adyenWebhookPayloads,
  decodeAdyenNotification,
  parsedNotificationOf,
  verifyAdyenNotification
} from "./webhook.ts"

const unreachable = (value: never): never => value

const snippet = (body: string): string => body.slice(0, 200)

const encodePayment = (value: AdyenPaymentRequest): string =>
  Schema.encodeSync(Schema.fromJsonString(AdyenPaymentRequest))(value)

const encodeCapture = (value: AdyenCaptureRequest): string =>
  Schema.encodeSync(Schema.fromJsonString(AdyenCaptureRequest))(value)

const encodeCancel = (value: AdyenCancelRequest): string =>
  Schema.encodeSync(Schema.fromJsonString(AdyenCancelRequest))(value)

const encodeRefund = (value: AdyenRefundRequest): string =>
  Schema.encodeSync(Schema.fromJsonString(AdyenRefundRequest))(value)

const decodePayment = (body: string): Option.Option<AdyenPaymentResponse> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(AdyenPaymentResponse))(body)

const decodeModification = (body: string): Option.Option<AdyenModificationResponse> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(AdyenModificationResponse))(body)

const decodeServiceError = (body: string): Option.Option<AdyenServiceError> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(AdyenServiceError))(body)

const adyenAmountOf = (money: Money): Option.Option<AdyenAmount> => {
  if (money.amount < 0n || money.amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    return Option.none()
  }
  return Option.some({ currency: money.currency, value: Number(money.amount) })
}

const wirePaymentMethodOf = (method: PaymentMethod): Option.Option<AdyenPaymentMethod> => {
  switch (method._tag) {
    case "card":
      // The vault does not hand the adapter Adyen's encrypted card fields yet,
      // so the vault token stands in for a stored payment method. Live Adyen
      // rejects a token it never issued; the vault wiring is a separate unit.
      return Option.some({ type: "scheme", storedPaymentMethodId: method.token })
    case "wallet_redirect":
      return Option.some({ type: method.provider })
    case "mobile_money":
    case "bank_transfer":
      return Option.none()
    default:
      return unreachable(method)
  }
}

type PaymentRequestBuild =
  | { readonly _tag: "built"; readonly request: AdyenPaymentRequest }
  | { readonly _tag: "invalid"; readonly field: string }

/**
 * Manual capture is Adyen's default (a delayed capture you trigger yourself),
 * so only an automatic capture needs `captureDelayHours: 0`.
 */
const paymentRequestOf = (config: AdyenConfig, request: AuthorizeRequest): PaymentRequestBuild => {
  const amount = adyenAmountOf(request.amount)
  if (Option.isNone(amount)) {
    return { _tag: "invalid", field: "amount" }
  }
  const paymentMethod = wirePaymentMethodOf(request.paymentMethod)
  if (Option.isNone(paymentMethod)) {
    return { _tag: "invalid", field: "paymentMethod" }
  }
  if (request.paymentMethod._tag === "wallet_redirect" && request.returnUrl === undefined) {
    return { _tag: "invalid", field: "returnUrl" }
  }
  const wire: Types.Mutable<AdyenPaymentRequest> = {
    amount: amount.value,
    reference: request.paymentId,
    merchantAccount: config.merchantAccount,
    paymentMethod: paymentMethod.value
  }
  if (request.captureMode === "automatic") {
    wire.captureDelayHours = 0
  }
  if (request.returnUrl !== undefined) {
    wire.returnUrl = request.returnUrl
  }
  if (request.country !== undefined) {
    wire.countryCode = request.country
  }
  if (Object.keys(request.metadata).length > 0) {
    wire.metadata = request.metadata
  }
  return { _tag: "built", request: wire }
}

const transactionPath = (reference: ConnectorReference, action: string): string =>
  `/payments/${encodeURIComponent(reference)}/${action}`

const requestOf = (
  config: AdyenConfig,
  path: string,
  body: string,
  idempotencyKey: string | undefined
): HttpClientRequest.HttpClientRequest => {
  const request = HttpClientRequest.post(`${baseUrlOf(config)}${path}`).pipe(
    HttpClientRequest.setHeader("x-api-key", config.apiKey),
    HttpClientRequest.bodyText(body, "application/json")
  )
  return idempotencyKey === undefined
    ? request
    : HttpClientRequest.setHeader(request, "idempotency-key", idempotencyKey)
}

interface WireResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

const retryAfterMsOf = (headers: Readonly<Record<string, string>>): number => {
  const raw = headers["retry-after"]
  if (raw === undefined) {
    return 1000
  }
  const seconds = Number.parseInt(raw, 10)
  return Number.isNaN(seconds) || seconds < 0 ? 1000 : seconds * 1000
}

const declinedOf = (rawCode: string, rawMessage: string, input: AdyenDeclineInput): ConnectorDeclined =>
  new ConnectorDeclined({
    declineCode: declineCodeOf(input),
    rawCode,
    rawMessage
  })

/**
 * A transport failure never reached Adyen, so it carries no HTTP status; `0`
 * keeps `ConnectorUnavailable` retryable without inventing a status code.
 */
const transportErrorOf = (error: HttpClientError.HttpClientError): ConnectorError => {
  switch (error.reason._tag) {
    case "TransportError":
      return new ConnectorUnavailable({ status: 0 })
    case "InvalidUrlError":
    case "EncodeError":
      return new ConnectorInvalidRequest({})
    case "StatusCodeError":
    case "DecodeError":
    case "EmptyBodyError":
      return new ConnectorUnexpectedResponse({ status: 0, bodySnippet: snippet(error.message) })
    default:
      return unreachable(error.reason)
  }
}

const failureOf = (response: WireResponse): Option.Option<ConnectorError> => {
  const status = response.status
  if (status < 400) {
    return Option.none()
  }
  if (status === 401 || status === 403) {
    return Option.some(new ConnectorAuthFailed())
  }
  if (status === 429) {
    return Option.some(new ConnectorRateLimited({ retryAfterMs: retryAfterMsOf(response.headers) }))
  }
  if (status >= 500) {
    return Option.some(new ConnectorUnavailable({ status }))
  }
  if (status === 402) {
    const error = Option.getOrUndefined(decodeServiceError(response.body))
    return Option.some(
      declinedOf(error?.errorCode ?? String(status), error?.message ?? snippet(response.body), {
        resultCode: "Refused",
        refusalReason: error?.message,
        errorCode: error?.errorCode
      })
    )
  }
  return Option.some(new ConnectorInvalidRequest({}))
}

const send = <A>(
  config: AdyenConfig,
  request: HttpClientRequest.HttpClientRequest,
  interpret: (response: WireResponse) => Effect.Effect<A, ConnectorError>
): Effect.Effect<A, ConnectorError, HttpClient.HttpClient> =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(request)
    const body = yield* response.text
    return yield* interpret({ status: response.status, headers: response.headers, body })
  }).pipe(
    Effect.timeout(config.timeoutMs),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportErrorOf(error)))
  )

const nextActionOf = (response: AdyenPaymentResponse, returnUrl: string | undefined): NextAction => {
  const action = response.action
  if (action !== undefined && action.type === "redirect" && action.url !== undefined) {
    const redirect: Types.Mutable<Extract<NextAction, { _tag: "redirect_to_url" }>> = {
      _tag: "redirect_to_url",
      url: action.url
    }
    if (returnUrl !== undefined) {
      redirect.returnUrl = returnUrl
    }
    return redirect
  }
  const flavour = action === undefined ? response.resultCode : `${response.resultCode} (${action.type})`
  return {
    _tag: "display_otp",
    message: `Adyen ${flavour}: the shopper must complete authentication before this payment can continue.`
  }
}

type AuthorizeOutcome =
  | { readonly _tag: "result"; readonly result: AuthorizeResult; readonly status: ConnectorSyncStatus }
  | { readonly _tag: "declined"; readonly error: ConnectorDeclined; readonly status: ConnectorSyncStatus }

/** Adyen's numeric refusal code is the stable identifier; the sentence is not. */
const rawCodeOf = (response: AdyenPaymentResponse): string =>
  response.refusalReasonCode === undefined
    ? (response.refusalReason ?? response.resultCode)
    : String(response.refusalReasonCode)

const authorizeOutcomeOf = (
  response: AdyenPaymentResponse,
  request: AuthorizeRequest
): Option.Option<AuthorizeOutcome> => {
  const amount = request.amount
  const declined = (rawCode: string, input: AdyenDeclineInput): AuthorizeOutcome => {
    const error = declinedOf(rawCode, response.refusalReason ?? "", input)
    return {
      _tag: "declined",
      error,
      status: {
        _tag: "declined",
        declineCode: error.declineCode,
        rawCode: error.rawCode,
        rawMessage: error.rawMessage
      }
    }
  }
  const declineInput = (resultCode: string): AdyenDeclineInput => ({
    resultCode,
    refusalReason: response.refusalReason,
    refusalReasonCode: response.refusalReasonCode
  })
  switch (response.resultCode) {
    case "Authorised": {
      const reference = connectorReference(response.pspReference)
      const automatic = request.captureMode === "automatic"
      // captureDelayHours: 0 tells Adyen to capture without a call from us, so
      // the cached status reports what the authorize result already promised.
      return Option.some({
        _tag: "result",
        result: automatic
          ? { _tag: "authorized", reference, amount, rawStatus: response.resultCode, captured: true }
          : { _tag: "authorized", reference, amount, rawStatus: response.resultCode },
        status: automatic
          ? { _tag: "captured", amount, rawStatus: response.resultCode }
          : { _tag: "authorized", amount, rawStatus: response.resultCode }
      })
    }
    case "Pending":
    case "Received":
      return Option.some({
        _tag: "result",
        result: {
          _tag: "authorized",
          reference: connectorReference(response.pspReference),
          amount,
          rawStatus: response.resultCode,
          pending: true
        },
        status: { _tag: "pending", rawStatus: response.resultCode }
      })
    case "RedirectShopper":
    case "ChallengeShopper":
    case "IdentifyShopper": {
      const nextAction = nextActionOf(response, request.returnUrl)
      return Option.some({
        _tag: "result",
        result: {
          _tag: "requires_action",
          reference: connectorReference(response.pspReference),
          amount,
          nextAction,
          rawStatus: response.resultCode
        },
        status: { _tag: "requires_action", nextAction, rawStatus: response.resultCode }
      })
    }
    case "Refused":
      return Option.some(declined(rawCodeOf(response), declineInput("Refused")))
    case "Cancelled":
      return Option.some(declined(rawCodeOf(response), declineInput("Cancelled")))
    case "Error":
      return Option.some(declined(rawCodeOf(response), declineInput("Error")))
    default:
      return Option.none()
  }
}

const authorizedAmountOf = (status: ConnectorSyncStatus | undefined): Money | undefined => {
  if (status === undefined) {
    return undefined
  }
  switch (status._tag) {
    case "pending":
    case "canceled":
    case "declined":
    case "requires_action":
      return undefined
    case "authorized":
      return status.amount
    case "partially_captured":
      return status.authorizedAmount
    case "captured":
      return status.amount
    default:
      return unreachable(status)
  }
}

const captureStatusOf = (
  previous: ConnectorSyncStatus | undefined,
  captured: Money,
  rawStatus: string
): ConnectorSyncStatus => {
  const authorized = authorizedAmountOf(previous)
  const partial =
    authorized !== undefined &&
    authorized.currency === captured.currency &&
    captured.amount < authorized.amount
  return partial
    ? { _tag: "partially_captured", authorizedAmount: authorized, capturedAmount: captured, rawStatus }
    : { _tag: "captured", amount: captured, rawStatus }
}

const interpreter =
  <A>(decode: (body: string) => Option.Option<A>) =>
  (response: WireResponse): Effect.Effect<A, ConnectorError> => {
    const failure = failureOf(response)
    if (Option.isSome(failure)) {
      return Effect.fail(failure.value)
    }
    const decoded = decode(response.body)
    return Option.isSome(decoded)
      ? Effect.succeed(decoded.value)
      : Effect.fail(new ConnectorUnexpectedResponse({ status: response.status, bodySnippet: snippet(response.body) }))
  }

const interpretPayment = interpreter(decodePayment)
const interpretModification = interpreter(decodeModification)

const adyenCountries = [
  "AT", "AU", "BE", "BG", "CA", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GR",
  "HK", "HR", "HU", "IE", "IS", "IT", "LT", "LU", "LV", "MT", "NL", "NO", "NZ", "PL", "PT", "RO",
  "SE", "SG", "SI", "SK", "US"
].map(countryCode)

/**
 * `sync` answers from the status the adapter recorded in this process, because
 * Adyen exposes no payment-status lookup. A caller that needs the state to
 * survive a process restart reads it from Adyen's webhooks instead, which is
 * why `sync` stays declared false.
 */
const capabilities: ConnectorCapabilities = {
  connector: "adyen",
  methods: ["card", "wallet_redirect"],
  currencies: [...currencyCodes],
  countries: adyenCountries,
  captureModes: ["automatic", "manual"],
  webhook: "hmac_sha256",
  partialCapture: true,
  partialRefund: true,
  multipleCapture: true,
  voidAuthorization: true,
  sync: false,
  networkTokens: false
}

export const makeAdyenConnector = Effect.fn("makeAdyenConnector")(function*(
  config: AdyenConfig
): Effect.fn.Return<ConnectorShape> {
  const paymentStatuses = yield* Ref.make(HashMap.empty<ConnectorReference, ConnectorSyncStatus>())
  const refundStatuses = yield* Ref.make(HashMap.empty<string, RefundSyncStatus>())

  const recordPayment = (
    reference: ConnectorReference,
    status: ConnectorSyncStatus
  ): Effect.Effect<void> => Ref.update(paymentStatuses, HashMap.set(reference, status))

  const recordRefund = (reference: string, status: RefundSyncStatus): Effect.Effect<void> =>
    Ref.update(refundStatuses, HashMap.set(reference, status))

  const paymentStatus = (
    reference: ConnectorReference
  ): Effect.Effect<Option.Option<ConnectorSyncStatus>> =>
    Effect.map(Ref.get(paymentStatuses), (current) => HashMap.get(current, reference))

  const refundStatus = (reference: string): Effect.Effect<Option.Option<RefundSyncStatus>> =>
    Effect.map(Ref.get(refundStatuses), (current) => HashMap.get(current, reference))

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const build = paymentRequestOf(config, request)
      if (build._tag === "invalid") {
        return yield* new ConnectorInvalidRequest({ field: build.field })
      }
      const response = yield* send(
        config,
        requestOf(config, "/payments", encodePayment(build.request), request.idempotencyKey),
        interpretPayment
      )
      const outcome = authorizeOutcomeOf(response, request)
      if (Option.isNone(outcome)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: snippet(`resultCode ${response.resultCode}`)
        })
      }
      const decided = outcome.value
      yield* recordPayment(connectorReference(response.pspReference), decided.status)
      if (decided._tag === "declined") {
        return yield* decided.error
      }
      return decided.result
    })

  const capture = (
    request: CaptureRequest
  ): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const amount = adyenAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const response = yield* send(
        config,
        requestOf(
          config,
          transactionPath(request.reference, "captures"),
          encodeCapture({
            amount: amount.value,
            merchantAccount: config.merchantAccount,
            reference: `${request.paymentId}-capture`
          }),
          request.idempotencyKey
        ),
        interpretModification
      )
      const previous = yield* paymentStatus(request.reference)
      yield* recordPayment(
        request.reference,
        captureStatusOf(Option.getOrUndefined(previous), request.amount, response.status)
      )
      return {
        _tag: "captured",
        reference: request.reference,
        amount: request.amount,
        rawStatus: response.status
      }
    })

  const voidAuthorization = (
    request: VoidRequest
  ): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const response = yield* send(
        config,
        requestOf(
          config,
          transactionPath(request.reference, "cancels"),
          encodeCancel({
            merchantAccount: config.merchantAccount,
            reference: `${request.paymentId}-cancel`
          }),
          request.idempotencyKey
        ),
        interpretModification
      )
      yield* recordPayment(request.reference, { _tag: "canceled", rawStatus: response.status })
      return { _tag: "voided", reference: request.reference, rawStatus: response.status }
    })

  const refund = (
    request: RefundRequest
  ): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const amount = adyenAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const response = yield* send(
        config,
        requestOf(
          config,
          transactionPath(request.reference, "refunds"),
          encodeRefund({
            amount: amount.value,
            merchantAccount: config.merchantAccount,
            reference: request.refundId
          }),
          request.idempotencyKey
        ),
        interpretModification
      )
      const refundReference = connectorReference(response.pspReference)
      yield* recordRefund(refundReference, { _tag: "pending", rawStatus: response.status })
      return {
        _tag: "refunded",
        reference: request.reference,
        refundReference,
        amount: request.amount,
        rawStatus: response.status
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const current = yield* paymentStatus(request.reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      return { reference: request.reference, status: current.value }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const current = yield* refundStatus(request.refundReference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "refundReference" })
      }
      return current.value
    })

  const verifyWebhook = (
    request: WebhookRequest
  ): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> => {
    const decoded = decodeAdyenNotification(request.rawBody)
    if (Option.isNone(decoded)) {
      return Effect.fail(new ConnectorUnexpectedResponse({ status: 400, bodySnippet: snippet(request.rawBody) }))
    }
    return verifyAdyenNotification(config.hmacKey, decoded.value)
      ? Effect.void
      : Effect.fail(new ConnectorAuthFailed())
  }

  const parseWebhook = (
    request: WebhookRequest
  ): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const decoded = decodeAdyenNotification(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* new ConnectorUnexpectedResponse({ status: 400, bodySnippet: snippet(request.rawBody) })
      }
      if (!verifyAdyenNotification(config.hmacKey, decoded.value)) {
        return yield* new ConnectorAuthFailed()
      }
      const parsed = parsedNotificationOf(decoded.value)
      if (Option.isNone(parsed)) {
        return yield* new ConnectorUnexpectedResponse({ status: 400, bodySnippet: snippet(request.rawBody) })
      }
      const event = parsed.value.event
      if (event._tag === "payment") {
        yield* recordPayment(event.reference, event.status)
      } else if (Option.isSome(parsed.value.refundStatus)) {
        yield* recordRefund(event.reference, parsed.value.refundStatus.value)
      }
      return event
    })

  // Listing payment methods is a POST that creates nothing, and it needs both the
  // API key and the merchant account.
  const checkKeys = send(
    config,
    requestOf(config, "/paymentMethods", JSON.stringify({ merchantAccount: config.merchantAccount }), undefined),
    (response) =>
      Option.match(failureOf(response), {
        onNone: () => Effect.void,
        onSome: (error) => Effect.fail(error)
      })
  )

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

export const makeAdyenLayer = (config: AdyenConfig): Layer.Layer<Connector> =>
  Layer.effect(Connector, makeAdyenConnector(config))

const adyenCredentialFields = [
  {
    name: "apiKey",
    key: "api-key",
    label: "API key",
    placeholder: "Paste the Adyen API key",
    secret: true,
    optional: false
  },
  {
    name: "merchantAccount",
    key: "merchant-account",
    label: "Merchant account",
    placeholder: "Paste the Adyen merchant account name",
    secret: false,
    optional: false
  },
  {
    name: "urlPrefix",
    key: "url-prefix",
    label: "Live URL prefix",
    placeholder: "1797a841fbb37ca7-YourCompany",
    hint: "In your live Customer Area: Developers, API URLs, Prefix.",
    problemOf: (value) => (adyenPrefixOf(value) === undefined ? "It looks like 1797a841fbb37ca7-YourCompany." : undefined),
    secret: false,
    optional: false,
    liveOnly: true
  },
  {
    name: "hmacKey",
    key: "webhook-secret",
    label: "HMAC key",
    placeholder: "Paste the Adyen HMAC key",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

/** An account saved with neither a prefix nor a host is a test one, from when that was all Adyen could be here. */
const isAdyenSandbox = ({ baseUrl, urlPrefix = "" }: Readonly<Record<string, string>>): boolean =>
  baseUrl === adyenSandboxBaseUrl || urlPrefix.trim() === ""

// adyenDefaults only carry the knobs a merchant should not have to repeat; the
// secret fields still have to come from the account.
const adyenConfigOf = (credentials: Readonly<Record<string, string>>) => ({
  ...adyenDefaults,
  ...credentials,
  environment: isAdyenSandbox(credentials) ? "test" : "live",
  urlPrefix: adyenPrefixOf(credentials.urlPrefix ?? "") ?? credentials.urlPrefix,
  timeoutMs: Number(credentials.timeoutMs ?? adyenDefaults.timeoutMs)
})

export const adyenDefinition = {
  kind: "adyen",
  label: "Adyen",
  logo: "adyen",
  credentials: credentialSchemaOf(adyenCredentialFields),
  credentialFields: adyenCredentialFields,
  sandboxBaseUrl: adyenSandboxBaseUrl,
  isSandbox: isAdyenSandbox,
  capabilities,
  make: (credentials) =>
    Effect.flatMap(decodeConfig(AdyenConfig, adyenConfigOf(credentials)), (config) =>
      makeAdyenConnector(config)
    ),
  webhookPayloads: adyenWebhookPayloads
} satisfies ConnectorDefinition

export { AdyenConfig, adyenDefaults } from "./config.ts"
export type { AdyenLiveConfig, AdyenTestConfig } from "./config.ts"
export { adyenDeclineRows, declineCodeOf } from "./declines.ts"
export { signAdyenNotificationItem, signingStringOf, verifyAdyenNotification } from "./webhook.ts"
export type { AdyenNotification, AdyenNotificationItem } from "./webhook.ts"
