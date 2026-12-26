import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnexpectedResponse,
  ConnectorUnavailable,
  Timestamp
} from "@zepay/domain"
import type { ConnectorError, Money } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf, decodeConfig } from "../definition.ts"
import type { ConnectorCredentialField, ConnectorDefinition } from "../definition.ts"
import { connectorReference, countryCode } from "../primitives.ts"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureResult,
  ConnectorCapabilities,
  ConnectorSyncStatus,
  RefundRequest,
  RefundResult,
  RefundSyncStatus,
  SyncRefundRequest,
  SyncRequest,
  SyncResult,
  VoidResult,
  WebhookEvent,
  WebhookRequest
} from "../protocol.ts"
import { decodeReply, retryAfterMsOf, sendJson, snippetOf } from "./client.ts"
import type { JsonObject, RawReply } from "./client.ts"
import { declineCodeOf, failureOf } from "./codes.ts"
import type { KkiapayFailure } from "./codes.ts"
import { kkiapayCallbackUrlOf, KkiapayConfig, kkiapaySandboxBaseUrl } from "./config.ts"
import { digitsOf, moneyFrom, wholeAmountOf } from "./money.ts"
import { verifyKkiapayWebhook } from "./signature.ts"
import {
  KkiapayPaymentAnswer,
  KkiapayRevertAnswer,
  KkiapayTransaction,
  KkiapayWebhookBody
} from "./wire.ts"
import type { KkiapayTransaction as KkiapayTransactionValue } from "./wire.ts"

const capabilities: ConnectorCapabilities = {
  connector: "kkiapay",
  methods: ["mobile_money"],
  currencies: ["XOF"],
  countries: ["BJ", "CI", "TG", "SN", "NE"].map(countryCode),
  captureModes: ["automatic"],
  webhook: "shared_secret",
  partialCapture: false,
  partialRefund: false,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false
}

const mobileConfirmationMessage = "Confirm the payment on your phone to complete this payment"

const supportedNetworks: ReadonlySet<string> = new Set(["mtn", "moov"])

const supportedCountries: ReadonlySet<string> = new Set(["BJ", "CI", "TG", "SN", "NE"])

const notFoundStatuses: ReadonlySet<string> = new Set([
  "TRANSACTION_NOT_FOUND",
  "INVALID_TRANSACTION",
  "NOT_FOUND"
])

const errorOf = (failure: KkiapayFailure, rawCode: string, rawMessage: string): ConnectorError => {
  switch (failure._tag) {
    case "declined":
      return new ConnectorDeclined({ declineCode: failure.declineCode, rawCode, rawMessage })
    case "invalid":
      return new ConnectorInvalidRequest({ field: failure.field })
  }
}

const rejectedBody = (rawBody: string): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: 400, bodySnippet: rawBody.slice(0, 200) })

const publicHeaders = (config: KkiapayConfig) => ({
  accept: "application/json",
  "x-api-key": config.publicKey
})

const privateHeaders = (config: KkiapayConfig) => ({
  accept: "application/json",
  "X-API-KEY": config.publicKey,
  "X-PRIVATE-KEY": config.privateKey,
  "X-SECRET-KEY": config.secretKey
})

const metadataValue = (request: AuthorizeRequest, key: string): string | undefined => {
  const value = request.metadata[key]
  return value === undefined || value === "" ? undefined : value
}

const ChannelBody = Schema.Union([
  Schema.String,
  Schema.Struct({ channel: Schema.String }),
  Schema.Struct({ contact: Schema.String })
])

const channelOf = (text: string): Option.Option<string> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ChannelBody))(text)
  if (Option.isSome(decoded)) {
    const channel = typeof decoded.value === "string"
      ? decoded.value
      : "channel" in decoded.value
        ? decoded.value.channel
        : decoded.value.contact
    const trimmed = channel.trim()
    return trimmed === "" ? Option.none() : Option.some(trimmed)
  }
  const trimmed = text.trim()
  return trimmed === "" || trimmed.startsWith("{") || trimmed.startsWith("[")
    ? Option.none()
    : Option.some(trimmed)
}

const answerOf = (text: string): Option.Option<typeof KkiapayPaymentAnswer.Type> =>
  text.trim() === ""
    ? Option.some({})
    : Schema.decodeUnknownOption(Schema.fromJsonString(KkiapayPaymentAnswer))(text)

const failureFromReply = (reply: RawReply): Effect.Effect<never, ConnectorError> =>
  Effect.gen(function*() {
    if (reply.status === 401 || reply.status === 403) {
      return yield* new ConnectorAuthFailed()
    }
    if (reply.status === 429) {
      return yield* new ConnectorRateLimited({ retryAfterMs: retryAfterMsOf(reply.headers) })
    }
    if (reply.status === 408) {
      return yield* new ConnectorTimeout()
    }
    if (reply.status >= 500) {
      return yield* new ConnectorUnavailable({ status: reply.status })
    }
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(KkiapayPaymentAnswer))(reply.text)
    if (Option.isSome(decoded)) {
      const code = decoded.value.status ?? decoded.value.reason
      if (code !== null && code !== undefined && code.trim() !== "") {
        const message = decoded.value.message ?? decoded.value.reason ?? code
        return yield* errorOf(failureOf(code), code, message)
      }
    }
    if (reply.status === 400 || reply.status === 404 || reply.status === 409 || reply.status === 422) {
      return yield* new ConnectorInvalidRequest({})
    }
    return yield* new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: snippetOf(reply.text) })
  })

const amountOf = (transaction: KkiapayTransactionValue): Option.Option<Money> =>
  transaction.amount === null || transaction.amount === undefined
    ? Option.none()
    : moneyFrom(transaction.amount, "XOF")

const feeOf = (transaction: KkiapayTransactionValue): Option.Option<Money> =>
  transaction.fees === null || transaction.fees === undefined
    ? Option.none()
    : moneyFrom(transaction.fees, "XOF")

const failureCodeOf = (transaction: KkiapayTransactionValue): string => {
  const code = transaction.failureCode
  if (code !== null && code !== undefined && code.trim() !== "") {
    return code
  }
  return transaction.reason ?? transaction.status
}

const messageOf = (transaction: KkiapayTransactionValue): string => {
  const message = transaction.failureMessage
  if (message !== null && message !== undefined && message.trim() !== "") {
    return message
  }
  return transaction.reason ?? `KkiaPay said ${transaction.status}`
}

const statusOf = (transaction: KkiapayTransactionValue): Option.Option<ConnectorSyncStatus> => {
  const rawStatus = transaction.status
  switch (rawStatus.toUpperCase()) {
    case "SUCCESS":
    case "COMPLETE":
    case "COMPLETED": {
      const amount = amountOf(transaction)
      return Option.map(amount, (value): ConnectorSyncStatus => ({ _tag: "captured", amount: value, rawStatus }))
    }
    case "PENDING":
    case "INITIATED":
    case "PROCESSING":
      return Option.some({ _tag: "pending", rawStatus })
    case "FAILED":
    case "INSUFFICIENT_FUND": {
      const rawCode = failureCodeOf(transaction)
      return Option.some({
        _tag: "declined",
        declineCode: declineCodeOf(rawCode),
        rawCode,
        rawMessage: messageOf(transaction)
      })
    }
    case "CANCELED":
    case "CANCELLED":
      return Option.some({ _tag: "canceled", rawStatus })
    default:
      return Option.none()
  }
}

type TransactionReading =
  | { readonly _tag: "found"; readonly transaction: KkiapayTransactionValue }
  | { readonly _tag: "unknown" }

interface PaymentBody extends JsonObject {
  phoneNumber: string
  amount: number
  contact: string
  partnerId: string
  callback: string
  firstname?: string
  lastname?: string
  email?: string
}

const capture = (): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const voidAuthorization = (): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const syncRefund = (
  _request: SyncRefundRequest
): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "refund" }))

export const makeKkiapayConnector = (config: KkiapayConfig): ConnectorShape => {
  const readTransaction = (
    transactionId: string
  ): Effect.Effect<TransactionReading, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const sent = yield* sendJson(config, {
        method: "POST",
        path: "/api/v1/transactions/status",
        body: { transactionId },
        headers: privateHeaders(config)
      })
      if (sent.status === 400 || sent.status === 404 || sent.status === 422) {
        return { _tag: "unknown" }
      }
      if (sent.status < 200 || sent.status > 299) {
        return yield* failureFromReply(sent)
      }
      const reply = yield* decodeReply(sent, KkiapayTransaction)
      return notFoundStatuses.has(reply.body.status.toUpperCase())
        ? { _tag: "unknown" }
        : { _tag: "found", transaction: reply.body }
    })

  const claimChannel = (): Effect.Effect<string, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const sent = yield* sendJson(config, {
        method: "GET",
        path: "/api/v1/utils/claimchannel",
        headers: publicHeaders(config)
      })
      if (sent.status < 200 || sent.status > 299) {
        return yield* failureFromReply(sent)
      }
      const channel = channelOf(sent.text)
      if (Option.isNone(channel)) {
        return yield* new ConnectorUnexpectedResponse({ status: sent.status, bodySnippet: snippetOf(sent.text) })
      }
      return channel.value
    })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (request.paymentMethod._tag !== "mobile_money") {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod" })
      }
      const method = request.paymentMethod
      if (request.amount.currency !== "XOF") {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const amount = wholeAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      if (
        !supportedNetworks.has(method.provider) ||
        request.country === undefined ||
        !supportedCountries.has(request.country)
      ) {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod.provider" })
      }
      const channel = yield* claimChannel()
      const partnerId = request.idempotencyKey
      const body: PaymentBody = {
        phoneNumber: digitsOf(method.phoneNumber),
        amount: amount.value,
        contact: channel,
        partnerId,
        callback: kkiapayCallbackUrlOf(request.connectorAccountId)
      }
      const firstname = metadataValue(request, "first_name")
      const lastname = metadataValue(request, "last_name")
      const email = metadataValue(request, "email")
      if (firstname !== undefined) {
        body.firstname = firstname
      }
      if (lastname !== undefined) {
        body.lastname = lastname
      }
      if (email !== undefined) {
        body.email = email
      }
      const sent = yield* sendJson(config, {
        method: "POST",
        path: "/api/v1/payments/request",
        body,
        headers: publicHeaders(config)
      })
      if (sent.status !== 200) {
        return yield* failureFromReply(sent)
      }
      const answer = answerOf(sent.text)
      if (Option.isNone(answer)) {
        return yield* new ConnectorUnexpectedResponse({ status: sent.status, bodySnippet: snippetOf(sent.text) })
      }
      const transactionId = answer.value.transactionId?.trim()
      const reference = transactionId !== undefined && transactionId !== "" ? transactionId : partnerId
      return {
        _tag: "requires_action",
        reference: connectorReference(reference),
        amount: request.amount,
        nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
        rawStatus: answer.value.status ?? "REQUESTED"
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reading = yield* readTransaction(request.reference)
      // Before any callback the reference is still the attempt id, not a
      // KkiaPay transaction id, so the status endpoint cannot know it. That is
      // a payment still waiting on its phone, not a failure.
      if (reading._tag === "unknown") {
        return { reference: request.reference, status: { _tag: "pending", rawStatus: "PENDING" } }
      }
      const status = statusOf(reading.transaction)
      if (Option.isNone(status)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `transaction ${request.reference} reported ${reading.transaction.status}`
        })
      }
      const fee = feeOf(reading.transaction)
      return {
        reference: request.reference,
        status: status.value,
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const refund = (request: RefundRequest): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reading = yield* readTransaction(request.reference)
      if (reading._tag === "unknown") {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const full = amountOf(reading.transaction)
      if (
        Option.isNone(full) ||
        full.value.amount !== request.amount.amount ||
        full.value.currency !== request.amount.currency
      ) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const sent = yield* sendJson(config, {
        method: "POST",
        path: "/api/v1/transactions/revert",
        body: { transactionId: request.reference },
        headers: privateHeaders(config)
      })
      if (sent.status < 200 || sent.status > 299) {
        return yield* failureFromReply(sent)
      }
      const decoded: Option.Option<typeof KkiapayRevertAnswer.Type> = sent.text.trim() === ""
        ? Option.some({})
        : Schema.decodeUnknownOption(Schema.fromJsonString(KkiapayRevertAnswer))(sent.text)
      if (Option.isNone(decoded)) {
        return yield* new ConnectorUnexpectedResponse({ status: sent.status, bodySnippet: snippetOf(sent.text) })
      }
      const rawStatus = decoded.value.status?.toUpperCase() ?? "SUCCESS"
      if (rawStatus !== "SUCCESS") {
        return yield* new ConnectorInvalidRequest({ field: "refund" })
      }
      return {
        _tag: "refunded",
        reference: request.reference,
        refundReference: request.reference,
        amount: request.amount,
        rawStatus
      }
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyKkiapayWebhook(config.webhookSecret, request)

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      yield* verifyKkiapayWebhook(config.webhookSecret, request)
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(KkiapayWebhookBody))(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* rejectedBody(request.rawBody)
      }
      const body = decoded.value
      const transactionId = body.transactionId.trim()
      if (transactionId === "") {
        return yield* rejectedBody(request.rawBody)
      }
      // The callback body is only a claim about which transaction changed.
      // KkiaPay's own status answer decides the outcome and the amount.
      const reading = yield* readTransaction(transactionId)
      if (reading._tag === "unknown") {
        return yield* rejectedBody(request.rawBody)
      }
      const transaction = reading.transaction
      const status = statusOf(transaction)
      if (Option.isNone(status)) {
        return yield* rejectedBody(request.rawBody)
      }
      const claimed = body.amount === null || body.amount === undefined
        ? Option.none()
        : moneyFrom(body.amount, "XOF")
      const confirmed = amountOf(transaction)
      if (
        Option.isNone(claimed) ||
        Option.isNone(confirmed) ||
        claimed.value.amount !== confirmed.value.amount ||
        claimed.value.currency !== confirmed.value.currency
      ) {
        return yield* rejectedBody(request.rawBody)
      }
      const partnerId = (body.partnerId ?? transaction.partnerId ?? "").trim()
      if (partnerId === "") {
        return yield* rejectedBody(request.rawBody)
      }
      const now = yield* Clock.currentTimeMillis
      return {
        _tag: "payment",
        eventId: `${transactionId}:${transaction.status}`,
        occurredAt: Schema.decodeSync(Timestamp)(new Date(now).toISOString()),
        rawType: `transaction.${transaction.status.toLowerCase()}`,
        reference: connectorReference(partnerId),
        providerReference: connectorReference(transactionId),
        status: status.value
      }
    })

  return {
    // No documented read that moves no money: see docs/providers.md.
    checkKeys: Option.none(),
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
}

export const makeKkiapayLayer = (config: KkiapayConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makeKkiapayConnector(config))

const kkiapayCredentialFields = [
  {
    name: "publicKey",
    key: "api-key",
    label: "Public key",
    placeholder: "Paste the KkiaPay public key",
    secret: false,
    optional: false
  },
  {
    name: "privateKey",
    key: "private-key",
    label: "Private key",
    placeholder: "Paste the KkiaPay private key",
    secret: true,
    optional: false
  },
  {
    name: "secretKey",
    key: "secret-key",
    label: "Secret key",
    placeholder: "Paste the KkiaPay secret key",
    secret: true,
    optional: false
  },
  {
    name: "webhookSecret",
    key: "webhook-secret",
    label: "Webhook secret",
    placeholder: "Paste the KkiaPay dashboard secret",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const kkiapayDefinition = {
  kind: "kkiapay",
  label: "KkiaPay",
  logo: "kkiapay",
  credentials: credentialSchemaOf(kkiapayCredentialFields),
  credentialFields: kkiapayCredentialFields,
  sandboxBaseUrl: kkiapaySandboxBaseUrl,
  capabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(KkiapayConfig, credentials), (config) => makeKkiapayConnector(config))
} satisfies ConnectorDefinition

export {
  KkiapayConfig,
  kkiapayCallbackBaseUrl,
  kkiapayCallbackUrlOf,
  kkiapayDefaults,
  kkiapayLiveBaseUrl,
  kkiapaySandboxBaseUrl
} from "./config.ts"
export { declineCodeOf, failureOf, kkiapayFailureRows } from "./codes.ts"
export type { KkiapayFailure, KkiapayFailureRow } from "./codes.ts"
export { digitsOf, moneyFrom, wholeAmountOf } from "./money.ts"
export { kkiapaySecretHeader, verifyKkiapayWebhook } from "./signature.ts"
