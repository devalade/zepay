import { Effect, Layer, Option, Schema } from "effect"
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
  Timestamp
} from "@zepay/domain"
import type { CurrencyCode, MobileMoneyProvider } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf, modeByStart, decodeConfig } from "../definition.ts"
import type { ConnectorCredentialField, ConnectorDefinition } from "../definition.ts"
import { connectorReference, countryCode } from "../primitives.ts"
import type { CountryCode } from "../protocol.ts"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureRequest,
  CaptureResult,
  ConnectorCapabilities,
  ConnectorReference,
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
import { resolveFlutterwaveConfig } from "./config.ts"
import type { FlutterwaveConfig } from "./config.ts"
import { declineCodeOf } from "./declines.ts"
import { verifyFlutterwaveWebhook } from "./signature.ts"
import {
  chargeReadingOf,
  FlutterwaveCharge,
  FlutterwaveRefund,
  FlutterwaveRefundRead,
  FlutterwaveRefundWebhook,
  feeOf,
  majorAmountOf,
  moneyFrom,
  refundStateOf,
  syncStatusOf
} from "./wire.ts"

const unreachable = (value: never): never => value

const flutterwaveCurrencies: ReadonlyArray<CurrencyCode> = ["NGN", "GHS", "KES", "ZAR", "XOF", "USD", "EUR"]

const flutterwaveCountries = ["NG", "GH", "KE", "ZA", "BJ", "SN", "CI", "BF", "US", "GB", "FR"].map(countryCode)

export const flutterwaveCapabilities: ConnectorCapabilities = {
  connector: "flutterwave",
  methods: ["card", "mobile_money"],
  currencies: flutterwaveCurrencies,
  countries: flutterwaveCountries,
  captureModes: ["automatic", "manual"],
  webhook: "hmac_sha256",
  partialCapture: true,
  partialRefund: true,
  multipleCapture: true,
  voidAuthorization: true,
  sync: true,
  networkTokens: false
}

interface RawResponse {
  readonly status: number
  readonly retryAfter: string | undefined
  readonly text: string
}

interface ReferenceParts {
  readonly transactionId: string
  readonly flwRef: string
}

/**
 * Flutterwave needs `data.id` for refunds and verification but `data.flw_ref`
 * for capture and void, so the reference a payment carries holds both. Only
 * this adapter reads its own reference format.
 */
const makeReference = (transactionId: string, flwRef: string): ConnectorReference =>
  connectorReference(`${transactionId}:${flwRef}`)

const referencePartsOf = (reference: ConnectorReference): Effect.Effect<ReferenceParts, ConnectorInvalidRequest> => {
  const separator = reference.indexOf(":")
  if (separator <= 0 || separator === reference.length - 1) {
    return Effect.fail(new ConnectorInvalidRequest({ field: "reference" }))
  }
  const transactionId = reference.slice(0, separator)
  if (!/^[0-9]+$/.test(transactionId)) {
    return Effect.fail(new ConnectorInvalidRequest({ field: "reference" }))
  }
  return Effect.succeed({ transactionId, flwRef: reference.slice(separator + 1) })
}

const currencyCountry = (currency: CurrencyCode): Option.Option<CountryCode> => {
  switch (currency) {
    case "NGN":
      return Option.some(countryCode("NG"))
    case "GHS":
      return Option.some(countryCode("GH"))
    case "KES":
      return Option.some(countryCode("KE"))
    case "ZAR":
      return Option.some(countryCode("ZA"))
    default:
      return Option.none()
  }
}

const mobileMoneyNetwork = (provider: MobileMoneyProvider): Option.Option<string> => {
  switch (provider) {
    case "mtn":
      return Option.some("MTN")
    case "orange":
      return Option.some("ORANGEMONEY")
    case "mpesa":
      return Option.some("MPESA")
    default:
      return Option.none()
  }
}

/**
 * Mobile money is charged through a country-specific endpoint, and XOF has no
 * single country, so the caller supplies `country` for Francophone wallets.
 */
const mobileMoneyChargeType = (currency: CurrencyCode): Option.Option<string> => {
  switch (currency) {
    case "GHS":
      return Option.some("mobile_money_ghana")
    case "KES":
      return Option.some("mpesa")
    case "XOF":
      return Option.some("mobile_money_franco")
    default:
      return Option.none()
  }
}

/**
 * Flutterwave requires the customer email on every charge and the connector
 * interface has no field for it yet, so it travels in `metadata` until
 * `AuthorizeRequest` grows one.
 */
const emailOf = (request: AuthorizeRequest): Option.Option<string> => {
  const email = request.metadata["email"]
  return email === undefined || email === "" ? Option.none() : Option.some(email)
}

interface CardChargeBody {
  token: string
  currency: CurrencyCode
  country: CountryCode
  amount: string
  email: string
  tx_ref: string
  meta: Readonly<Record<string, string>>
  narration?: string
  redirect_url?: string
  preauthorize?: boolean
}

interface MobileMoneyChargeBody {
  tx_ref: string
  amount: string
  currency: CurrencyCode
  country: CountryCode
  email: string
  phone_number: string
  network: string
  meta: Readonly<Record<string, string>>
}

interface CaptureBody {
  amount: string
}

interface RefundBody {
  amount: string
  comments?: string
}

type RequestBody = CardChargeBody | MobileMoneyChargeBody | CaptureBody | RefundBody

type ChargeCall =
  | { readonly _tag: "call"; readonly path: string; readonly body: RequestBody }
  | { readonly _tag: "invalid"; readonly field: string }

const unexpected = (response: RawResponse): Effect.Effect<never, ConnectorUnexpectedResponse> =>
  Effect.fail(new ConnectorUnexpectedResponse({ status: response.status, bodySnippet: response.text.slice(0, 200) }))

const unexpectedBody = (rawBody: string): Effect.Effect<never, ConnectorUnexpectedResponse> =>
  Effect.fail(new ConnectorUnexpectedResponse({ status: 400, bodySnippet: rawBody.slice(0, 200) }))

const FlutterwaveEnvelope = Schema.Struct({
  status: Schema.String,
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  data: Schema.optionalKey(Schema.Unknown)
})

/**
 * v3 wraps payment events as `{ event, data }` and sends refund events as a
 * flat object. Both are read through this shape first, then routed by event
 * type or by the refund amount field.
 */
const WebhookWrapper = Schema.Struct({
  event: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  data: Schema.optionalKey(Schema.Unknown)
})

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isTimeoutCause = (cause: unknown): boolean => {
  if (!isObject(cause)) {
    return false
  }
  if ("name" in cause && cause.name === "TimeoutError") {
    return true
  }
  return "message" in cause && typeof cause.message === "string" && cause.message.toLowerCase().includes("timeout")
}

const transportFailureOf = (error: HttpClientError.HttpClientError): ConnectorErrorShape => {
  switch (error.reason._tag) {
    case "InvalidUrlError":
      return new ConnectorInvalidRequest()
    case "TransportError":
      return isTimeoutCause(error.reason.cause) ? new ConnectorTimeout() : new ConnectorUnavailable({ status: 503 })
    case "DecodeError":
    case "EmptyBodyError":
    case "EncodeError":
    case "StatusCodeError":
      return new ConnectorUnavailable({ status: 503 })
    default:
      return unreachable(error.reason)
  }
}

type ConnectorErrorShape =
  | ConnectorAuthFailed
  | ConnectorDeclined
  | ConnectorInvalidRequest
  | ConnectorRateLimited
  | ConnectorTimeout
  | ConnectorUnavailable
  | ConnectorUnexpectedResponse

const envelopeOf = (response: RawResponse): Effect.Effect<typeof FlutterwaveEnvelope.Type, ConnectorUnexpectedResponse> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(FlutterwaveEnvelope))(response.text)
  if (Option.isNone(decoded) || decoded.value.status !== "success") {
    return unexpected(response)
  }
  return Effect.succeed(decoded.value)
}

const chargeOf = (
  envelope: typeof FlutterwaveEnvelope.Type,
  response: RawResponse
): Effect.Effect<FlutterwaveCharge, ConnectorUnexpectedResponse> => {
  const decoded = Schema.decodeUnknownOption(FlutterwaveCharge)(envelope.data)
  return Option.isNone(decoded) ? unexpected(response) : Effect.succeed(decoded.value)
}

const parsePaymentWebhook = (
  wrapper: typeof WebhookWrapper.Type,
  rawType: string,
  rawBody: string
): Effect.Effect<WebhookEvent, ConnectorErrorShape, HttpClient.HttpClient> =>
  Effect.gen(function*() {
    const decoded = Schema.decodeUnknownOption(FlutterwaveCharge)(wrapper.data)
    if (Option.isNone(decoded)) {
      return yield* unexpectedBody(rawBody)
    }
    const charge = decoded.value
    const occurredAt = Schema.decodeUnknownOption(Timestamp)(charge.created_at ?? "")
    const status = syncStatusOf(chargeReadingOf(charge, wrapper.message ?? ""), charge.status)
    if (Option.isNone(occurredAt) || Option.isNone(status)) {
      return yield* unexpectedBody(rawBody)
    }
    return {
      _tag: "payment",
      eventId: wrapper.id === undefined ? `${rawType}:${String(charge.id)}` : String(wrapper.id),
      occurredAt: occurredAt.value,
      rawType,
      reference: makeReference(String(charge.id), charge.flw_ref),
      status: status.value
    }
  })

export const makeFlutterwaveConnector = (config: FlutterwaveConfig): ConnectorShape => {
  const resolved = resolveFlutterwaveConfig(config)
  const baseUrl = resolved.baseUrl

  const send = (request: HttpClientRequest.HttpClientRequest): Effect.Effect<RawResponse, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      const response = yield* client.execute(request).pipe(
        Effect.timeoutOrElse({
          duration: resolved.requestTimeoutMs,
          orElse: () => Effect.fail(new ConnectorTimeout())
        }),
        Effect.catchTag("HttpClientError", (error) => Effect.fail(transportFailureOf(error)))
      )
      const text = yield* response.text.pipe(Effect.catchTag("HttpClientError", () => Effect.succeed("")))
      return { status: response.status, retryAfter: response.headers["retry-after"], text }
    })

  const retryAfterMsOf = (header: string | undefined): number => {
    if (header === undefined) {
      return resolved.rateLimitRetryAfterMs
    }
    const seconds = Number.parseInt(header, 10)
    return Number.isNaN(seconds) || seconds < 0 ? resolved.rateLimitRetryAfterMs : seconds * 1000
  }

  const ensureOk = (response: RawResponse): Effect.Effect<RawResponse, ConnectorErrorShape> => {
    if (response.status >= 200 && response.status < 300) {
      return Effect.succeed(response)
    }
    if (response.status === 401 || response.status === 403) {
      return Effect.fail(new ConnectorAuthFailed())
    }
    if (response.status === 429) {
      return Effect.fail(new ConnectorRateLimited({ retryAfterMs: retryAfterMsOf(response.retryAfter) }))
    }
    if (response.status === 402) {
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(FlutterwaveEnvelope))(response.text)
      const message = Option.isSome(decoded) ? decoded.value.message ?? "Declined" : "Declined"
      return Effect.fail(
        new ConnectorDeclined({ declineCode: declineCodeOf(message), rawCode: message, rawMessage: message })
      )
    }
    if (response.status >= 500) {
      return Effect.fail(new ConnectorUnavailable({ status: response.status }))
    }
    return Effect.fail(new ConnectorInvalidRequest())
  }

  const requestOf = (
    method: "GET" | "POST",
    path: string,
    body: RequestBody | null
  ): HttpClientRequest.HttpClientRequest => {
    const url = `${baseUrl}${path}`
    const bare = method === "GET" ? HttpClientRequest.get(url) : HttpClientRequest.post(url)
    const authorised = bare.pipe(
      HttpClientRequest.bearerToken(resolved.secretKey),
      HttpClientRequest.acceptJson
    )
    return body === null
      ? authorised
      : authorised.pipe(HttpClientRequest.bodyText(JSON.stringify(body), "application/json"))
  }

  const verifyTransaction = (transactionId: string): Effect.Effect<FlutterwaveCharge, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const response = yield* send(requestOf("GET", `/transactions/${encodeURIComponent(transactionId)}/verify`, null))
      const ok = yield* ensureOk(response)
      return yield* chargeOf(yield* envelopeOf(ok), ok)
    })

  const chargeCallOf = (request: AuthorizeRequest): ChargeCall => {
    const email = emailOf(request)
    if (Option.isNone(email)) {
      return { _tag: "invalid", field: "metadata.email" }
    }
    const currency = request.amount.currency
    const amount = majorAmountOf(request.amount)
    switch (request.paymentMethod._tag) {
      case "card": {
        const country = Option.firstSomeOf([
          Option.fromNullishOr(resolved.merchantCountry),
          Option.fromNullishOr(request.sellerCountry),
          Option.fromNullishOr(request.country),
          currencyCountry(currency)
        ])
        if (Option.isNone(country)) {
          return { _tag: "invalid", field: "country" }
        }
        const body: CardChargeBody = {
          token: request.paymentMethod.token,
          currency,
          country: country.value,
          amount,
          email: email.value,
          tx_ref: request.idempotencyKey,
          meta: request.metadata
        }
        if (request.description !== undefined) {
          body.narration = request.description
        }
        if (request.returnUrl !== undefined) {
          body.redirect_url = request.returnUrl
        }
        if (request.captureMode === "manual") {
          body.preauthorize = true
        }
        return { _tag: "call", path: "/tokenized-charges", body }
      }
      case "mobile_money": {
        const chargeType = mobileMoneyChargeType(currency)
        if (Option.isNone(chargeType)) {
          return { _tag: "invalid", field: "amount.currency" }
        }
        const network = mobileMoneyNetwork(request.paymentMethod.provider)
        if (Option.isNone(network)) {
          return { _tag: "invalid", field: "paymentMethod.provider" }
        }
        const country = Option.firstSomeOf([
          Option.fromNullishOr(request.country),
          currencyCountry(currency),
          Option.fromNullishOr(resolved.merchantCountry)
        ])
        if (Option.isNone(country)) {
          return { _tag: "invalid", field: "country" }
        }
        const body: MobileMoneyChargeBody = {
          tx_ref: request.idempotencyKey,
          amount,
          currency,
          country: country.value,
          email: email.value,
          phone_number: request.paymentMethod.phoneNumber,
          network: network.value,
          meta: request.metadata
        }
        return { _tag: "call", path: `/charges?type=${chargeType.value}`, body }
      }
      case "bank_transfer":
      case "wallet_redirect":
        return { _tag: "invalid", field: "paymentMethod" }
      default:
        return unreachable(request.paymentMethod)
    }
  }

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const call = chargeCallOf(request)
      if (call._tag === "invalid") {
        return yield* new ConnectorInvalidRequest({ field: call.field })
      }
      const response = yield* send(requestOf("POST", call.path, call.body))
      const ok = yield* ensureOk(response)
      const envelope = yield* envelopeOf(ok)
      const charge = yield* chargeOf(envelope, ok)
      const reference = makeReference(String(charge.id), charge.flw_ref)
      const reading = chargeReadingOf(charge, envelope.message ?? "")
      const fee = feeOf(charge)
      const feeField = Option.isSome(fee) ? { fee: fee.value } : undefined
      switch (reading._tag) {
        case "succeeded":
          return request.captureMode === "automatic"
            ? { _tag: "authorized", reference, amount: reading.amount, rawStatus: charge.status, captured: true, ...feeField }
            : { _tag: "authorized", reference, amount: reading.amount, rawStatus: charge.status, ...feeField }
        case "pending": {
          if (request.captureMode === "manual") {
            // preauthorize holds no funds until Flutterwave reports the charge
            // successful, so a charge still pending is not authorized.
            return { _tag: "authorized", reference, amount: reading.amount, rawStatus: charge.status, pending: true, ...feeField }
          }
          const nextAction = reading.nextAction ?? { _tag: "display_otp", message: "Complete the payment with Flutterwave" }
          return { _tag: "requires_action", reference, amount: reading.amount, nextAction, rawStatus: charge.status, ...feeField }
        }
        case "declined":
          return yield* new ConnectorDeclined({
            declineCode: reading.declineCode,
            rawCode: reading.rawCode,
            rawMessage: reading.rawMessage
          })
        case "canceled":
          return yield* new ConnectorDeclined({
            declineCode: "generic_decline",
            rawCode: charge.status,
            rawMessage: "Flutterwave canceled the charge"
          })
        case "unrecognised":
          return yield* unexpected(ok)
        default:
          return unreachable(reading)
      }
    })

  const capture = (
    request: CaptureRequest
  ): Effect.Effect<CaptureResult, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const parts = yield* referencePartsOf(request.reference)
      const response = yield* send(
        requestOf("POST", `/charges/${encodeURIComponent(parts.flwRef)}/capture`, {
          amount: majorAmountOf(request.amount)
        })
      )
      const ok = yield* ensureOk(response)
      const charge = yield* chargeOf(yield* envelopeOf(ok), ok)
      const captured = moneyFrom(charge.charged_amount ?? charge.amount, charge.currency)
      if (Option.isNone(captured)) {
        return yield* unexpected(ok)
      }
      return { _tag: "captured", reference: request.reference, amount: captured.value, rawStatus: charge.status }
    })

  const voidAuthorization = (
    request: VoidRequest
  ): Effect.Effect<VoidResult, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const parts = yield* referencePartsOf(request.reference)
      const response = yield* send(requestOf("POST", `/charges/${encodeURIComponent(parts.flwRef)}/void`, null))
      const ok = yield* ensureOk(response)
      const charge = yield* chargeOf(yield* envelopeOf(ok), ok)
      return { _tag: "voided", reference: request.reference, rawStatus: charge.status }
    })

  const refund = (request: RefundRequest): Effect.Effect<RefundResult, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const parts = yield* referencePartsOf(request.reference)
      const body: RefundBody = { amount: majorAmountOf(request.amount) }
      if (request.reason !== undefined) {
        body.comments = request.reason
      }
      const response = yield* send(
        requestOf("POST", `/transactions/${encodeURIComponent(parts.transactionId)}/refund`, body)
      )
      const ok = yield* ensureOk(response)
      const envelope = yield* envelopeOf(ok)
      const decoded = Schema.decodeUnknownOption(FlutterwaveRefund)(envelope.data)
      if (Option.isNone(decoded)) {
        return yield* unexpected(ok)
      }
      const refunded = moneyFrom(decoded.value.amount_refunded, request.amount.currency)
      if (Option.isNone(refunded)) {
        return yield* unexpected(ok)
      }
      return {
        _tag: "refunded",
        reference: request.reference,
        refundReference: connectorReference(String(decoded.value.id)),
        amount: refunded.value,
        rawStatus: decoded.value.status
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const parts = yield* referencePartsOf(request.reference)
      const response = yield* send(requestOf("GET", `/transactions/${encodeURIComponent(parts.transactionId)}/verify`, null))
      const ok = yield* ensureOk(response)
      const envelope = yield* envelopeOf(ok)
      const charge = yield* chargeOf(envelope, ok)
      const status = syncStatusOf(chargeReadingOf(charge, envelope.message ?? ""), charge.status)
      if (Option.isNone(status)) {
        return yield* unexpected(ok)
      }
      const fee = feeOf(charge)
      return {
        reference: request.reference,
        status: status.value,
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const response = yield* send(requestOf("GET", `/refunds/${encodeURIComponent(request.refundReference)}`, null))
      const ok = yield* ensureOk(response)
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(FlutterwaveRefundRead))(ok.text)
      if (Option.isNone(decoded)) {
        return yield* unexpected(ok)
      }
      const state = refundStateOf(decoded.value.status)
      if (Option.isNone(state)) {
        return yield* unexpected(ok)
      }
      switch (state.value) {
        case "pending":
          return { _tag: "pending", rawStatus: decoded.value.status }
        case "failed":
          return {
            _tag: "failed",
            error: new ConnectorDeclined({
              declineCode: "generic_decline",
              rawCode: decoded.value.status,
              rawMessage: `Flutterwave refund ${decoded.value.status}`
            }),
            rawStatus: decoded.value.status
          }
        case "succeeded": {
          const parts = yield* referencePartsOf(request.reference)
          const charge = yield* verifyTransaction(parts.transactionId)
          const amount = moneyFrom(decoded.value.amount_refunded, charge.currency)
          if (Option.isNone(amount)) {
            return yield* unexpected(ok)
          }
          return { _tag: "succeeded", amount: amount.value, rawStatus: decoded.value.status }
        }
        default:
          return unreachable(state.value)
      }
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorErrorShape, HttpClient.HttpClient> =>
    verifyFlutterwaveWebhook(resolved.webhookSecretHash, request)
      ? Effect.void
      : Effect.fail(new ConnectorAuthFailed())

  const parseRefundWebhook = (
    body: unknown,
    rawType: string,
    rawBody: string
  ): Effect.Effect<WebhookEvent, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const decoded = Schema.decodeUnknownOption(FlutterwaveRefundWebhook)(body)
      if (Option.isNone(decoded)) {
        return yield* unexpectedBody(rawBody)
      }
      const refund = decoded.value
      const transactionId = refund.transaction_id ?? refund.TransactionId
      const amountRefunded = refund.amount_refunded ?? refund.AmountRefunded
      const occurredAtRaw = refund.createdAt ?? refund.created_at ?? refund.updatedAt
      if (transactionId === undefined || amountRefunded === undefined || occurredAtRaw === undefined) {
        return yield* unexpectedBody(rawBody)
      }
      const occurredAt = Schema.decodeUnknownOption(Timestamp)(occurredAtRaw)
      const state = refundStateOf(refund.status)
      if (Option.isNone(occurredAt) || Option.isNone(state)) {
        return yield* unexpectedBody(rawBody)
      }
      const charge = yield* verifyTransaction(String(transactionId))
      const amount = moneyFrom(amountRefunded, charge.currency)
      if (Option.isNone(amount)) {
        return yield* unexpectedBody(rawBody)
      }
      return {
        _tag: "refund",
        eventId: `refund:${String(refund.id)}`,
        occurredAt: occurredAt.value,
        rawType: rawType === "" ? `refund.${refund.status}` : rawType,
        reference: connectorReference(String(refund.id)),
        paymentReference: makeReference(String(transactionId), charge.flw_ref),
        status: state.value,
        amount: amount.value
      }
    })

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorErrorShape, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (!verifyFlutterwaveWebhook(resolved.webhookSecretHash, request)) {
        return yield* new ConnectorAuthFailed()
      }
      const body = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(request.rawBody)
      if (Option.isNone(body)) {
        return yield* unexpectedBody(request.rawBody)
      }
      const wrapper = Schema.decodeUnknownOption(WebhookWrapper)(body.value)
      if (Option.isNone(wrapper)) {
        return yield* unexpectedBody(request.rawBody)
      }
      const rawType = wrapper.value.type ?? wrapper.value.event ?? ""
      const data = wrapper.value.data
      if (isObject(data) && ("amount_refunded" in data || "AmountRefunded" in data)) {
        return yield* parseRefundWebhook(data, rawType, request.rawBody)
      }
      if (isObject(body.value) && ("amount_refunded" in body.value || "AmountRefunded" in body.value)) {
        return yield* parseRefundWebhook(body.value, rawType, request.rawBody)
      }
      if (rawType.toLowerCase().startsWith("refund")) {
        return yield* parseRefundWebhook(body.value, rawType, request.rawBody)
      }
      if (rawType === "") {
        return yield* unexpectedBody(request.rawBody)
      }
      return yield* parsePaymentWebhook(wrapper.value, rawType, request.rawBody)
    })

  return {
    checkKeys: Option.some(Effect.asVoid(Effect.flatMap(send(requestOf("GET", "/balances", null)), ensureOk))),
    capabilities: flutterwaveCapabilities,
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    verifyWebhook,
    parseWebhook
  }
}

export const makeFlutterwaveLayer = (config: FlutterwaveConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makeFlutterwaveConnector(config))

const FlutterwaveCredentials = Schema.Struct({
  secretKey: Schema.NonEmptyString,
  webhookSecretHash: Schema.NonEmptyString,
  baseUrl: Schema.optionalKey(Schema.String)
})

const flutterwaveCredentialFields = [
  {
    name: "secretKey",
    key: "api-key",
    label: "Secret key",
    placeholder: "Paste the Flutterwave secret key",
    secret: true,
    optional: false
  },
  {
    name: "webhookSecretHash",
    key: "webhook-secret",
    label: "Secret hash",
    placeholder: "Paste the Flutterwave secret hash",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const flutterwaveDefinition = {
  kind: "flutterwave",
  label: "Flutterwave",
  logo: "flutterwave",
  credentials: credentialSchemaOf(flutterwaveCredentialFields),
  credentialFields: flutterwaveCredentialFields,
  keysMode: modeByStart(/^FLWSECK_TEST-/u, /^FLWSECK-/u),
  capabilities: flutterwaveCapabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(FlutterwaveCredentials, credentials), (config) =>
      makeFlutterwaveConnector(config)
    )
} satisfies ConnectorDefinition

export { resolveFlutterwaveConfig, flutterwaveApiBaseUrl } from "./config.ts"
export type { FlutterwaveConfig, ResolvedFlutterwaveConfig } from "./config.ts"
export { declineCodeOf, flutterwaveDeclineTable } from "./declines.ts"
export {
  flutterwaveSecretHashHeader,
  flutterwaveSignatureHeader,
  signFlutterwaveWebhook,
  verifyFlutterwaveWebhook
} from "./signature.ts"
