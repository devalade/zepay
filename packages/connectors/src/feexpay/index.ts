import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorUnexpectedResponse,
  Timestamp
} from "@zepay/domain"
import type { ConnectorError, NextAction } from "@zepay/domain"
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
  PayoutRequest,
  PayoutResult,
  PayoutSyncRequest,
  PayoutSyncResult,
  RefundResult,
  RefundSyncStatus,
  SyncRequest,
  SyncResult,
  VoidResult,
  WebhookEvent,
  WebhookRequest
} from "../protocol.ts"
import { callFeexpay, unexpectedFrom } from "./client.ts"
import type { JsonObject } from "./client.ts"
import { declineCodeOf, failureOf, payoutFailureOf } from "./codes.ts"
import type { FeexpayFailure } from "./codes.ts"
import { FeexpayConfig, feexpaySandboxBaseUrl } from "./config.ts"
import { listFeexpayTransactions } from "./history.ts"
import { digitsOf, moneyFrom, wholeAmountOf } from "./money.ts"
import { feexpayPayoutRows, networkCodeOf, payoutRowOf, redirectsWithUrl } from "./networks.ts"
import type { FeexpayPayoutRow } from "./networks.ts"
import { feexpayDeliveryHeader, verifyFeexpayWebhook } from "./signature.ts"
import { uuidFromKey } from "./uuid.ts"
import { FeexpayCardPayment, FeexpayPayment, FeexpayWebhookBody } from "./wire.ts"

type FeexpayPaymentValue = typeof FeexpayPayment.Type

const capabilities: ConnectorCapabilities = {
  connector: "feexpay",
  methods: ["mobile_money", "card"],
  currencies: ["XOF", "XAF"],
  countries: ["BJ", "CI", "SN", "TG", "CG"].map(countryCode),
  captureModes: ["automatic"],
  webhook: "hmac_sha256",
  partialCapture: false,
  partialRefund: false,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false,
  payouts: {
    currencies: ["XOF", "XAF"],
    countries: ["BJ", "CI", "SN", "CG"].map(countryCode)
  }
}

const mobileConfirmationMessage = "Confirm the payment on your phone to complete this payment"

const descriptionLimit = 40

const errorOf = (failure: FeexpayFailure, rawReason: string | undefined, rawMessage: string): ConnectorError => {
  switch (failure._tag) {
    case "declined":
      return new ConnectorDeclined({
        declineCode: failure.declineCode,
        rawCode: rawReason ?? "",
        rawMessage
      })
    case "invalid":
      return new ConnectorInvalidRequest({ field: failure.field })
  }
}

const messageOf = (payment: FeexpayPaymentValue): string =>
  payment.message ?? payment.reason ?? "FeexPay declined the payment"

const descriptionOf = (request: AuthorizeRequest): string =>
  (request.description ?? `Payment ${request.paymentId}`).slice(0, descriptionLimit)

const metadataValue = (request: AuthorizeRequest, key: string): string | undefined => {
  const value = request.metadata[key]
  return value === undefined || value === "" ? undefined : value
}

const firstMissing = (
  request: AuthorizeRequest,
  keys: ReadonlyArray<string>
): Option.Option<string> => {
  for (const key of keys) {
    if (metadataValue(request, key) === undefined) {
      return Option.some(key)
    }
  }
  return Option.none()
}

const readingOf = (payment: FeexpayPaymentValue): Option.Option<ConnectorSyncStatus> => {
  const rawStatus = payment.status
  switch (rawStatus.toUpperCase()) {
    case "SUCCESSFUL": {
      if (payment.amount === null || payment.amount === undefined || payment.currency === null ||
          payment.currency === undefined) {
        return Option.none()
      }
      return Option.map(
        moneyFrom(payment.amount, payment.currency),
        (amount): ConnectorSyncStatus => ({ _tag: "captured", amount, rawStatus })
      )
    }
    case "PENDING":
    case "IN PENDING STATE":
      return Option.some({ _tag: "pending", rawStatus })
    case "FAILED":
      return Option.some({
        _tag: "declined",
        declineCode: declineCodeOf(payment.reason ?? undefined),
        rawCode: payment.reason ?? "",
        rawMessage: messageOf(payment)
      })
    default:
      return Option.none()
  }
}

const rejectedBody = (rawBody: string): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: 400, bodySnippet: rawBody.slice(0, 200) })

const capture = (): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const voidAuthorization = (): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const refund = (): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "refund" }))

const syncRefund = (): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "refund" }))

interface MobileBody extends JsonObject {
  amount: number
  phoneNumber: string
  shop: string
  description: string
  callback_info: string
  first_name?: string
  last_name?: string
  email?: string
  return_url?: string
  cancel_url?: string
}

const payoutMotif = (reason: string | undefined): string => {
  const cleaned = (reason ?? "Payout")
    .replaceAll(/[^A-Za-z0-9 ]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
  return cleaned === "" ? "Payout" : cleaned.slice(0, 30)
}

const payoutPath = (
  request: PayoutRequest
): Effect.Effect<FeexpayPayoutRow, ConnectorError> =>
  Effect.gen(function*() {
    const row = payoutRowOf(request.recipient.network, countryCode(request.recipient.country))
    if (Option.isNone(row)) {
      return yield* new ConnectorInvalidRequest({ field: "recipient.network" })
    }
    return row.value
  })

const payoutStatusOf = (
  request: PayoutRequest,
  reference: string,
  payment: FeexpayPaymentValue
): Effect.Effect<PayoutSyncResult, ConnectorError> => {
  const rawStatus = payment.status.toUpperCase()
  const amount =
    payment.amount === null || payment.amount === undefined || payment.currency === null ||
        payment.currency === undefined
      ? Option.some(request.amount)
      : moneyFrom(payment.amount, payment.currency)
  switch (rawStatus) {
    case "SUCCESSFUL":
      return Effect.succeed({
        _tag: "succeeded",
        reference: connectorReference(reference),
        amount: Option.getOrElse(amount, () => request.amount),
        rawStatus: payment.status
      })
    case "PENDING":
    case "IN PENDING STATE":
      return Effect.succeed({
        _tag: "accepted",
        reference: connectorReference(reference),
        amount: request.amount,
        rawStatus: payment.status
      })
    case "FAILED": {
      const rawCode = payment.reason ?? ""
      return Effect.succeed({
        _tag: "failed",
        code: payoutFailureOf(rawCode),
        rawCode,
        rawMessage: payment.message ?? "FeexPay could not send the payout"
      })
    }
    default:
      return Effect.fail(
        new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `payout ${reference} reported ${payment.status}`
        })
      )
  }
}

export const makeFeexpayConnector = (config: FeexpayConfig): ConnectorShape => {
  const readPayment = (
    reference: string
  ): Effect.Effect<FeexpayPaymentValue, ConnectorError, HttpClient.HttpClient> =>
    Effect.map(
      callFeexpay(
        config,
        { method: "GET", path: `/api/transactions/public/single/status/${encodeURIComponent(reference)}` },
        FeexpayPayment
      ),
      (reply) => reply.body
    )

  const authorizeMobile = (
    request: AuthorizeRequest,
    method: Extract<AuthorizeRequest["paymentMethod"], { readonly _tag: "mobile_money" }>
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (request.country === undefined) {
        return yield* new ConnectorInvalidRequest({ field: "country" })
      }
      const network = networkCodeOf(method.provider, request.country)
      if (Option.isNone(network)) {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod.provider" })
      }
      const amount = wholeAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const idempotencyKey = yield* uuidFromKey(`feexpay-request:${request.idempotencyKey}`)
      const body: MobileBody = {
        amount: amount.value,
        phoneNumber: digitsOf(method.phoneNumber),
        shop: config.shopId,
        description: descriptionOf(request),
        callback_info: String(request.paymentId)
      }
      const first = metadataValue(request, "first_name")
      const last = metadataValue(request, "last_name")
      const email = metadataValue(request, "email")
      if (first !== undefined) {
        body.first_name = first
      }
      if (last !== undefined) {
        body.last_name = last
      }
      if (email !== undefined) {
        body.email = email
      }
      if (request.returnUrl !== undefined && redirectsWithUrl(network.value)) {
        body.return_url = request.returnUrl
        body.cancel_url = request.returnUrl
      }
      const reply = yield* callFeexpay(
        config,
        {
          method: "POST",
          path: `/api/transactions/public/requesttopay/${encodeURIComponent(network.value)}`,
          body,
          headers: { "Idempotency-Key": idempotencyKey }
        },
        FeexpayPayment
      )
      const reference = reply.body.reference
      if (reference === undefined || reference === "") {
        return yield* unexpectedFrom(reply)
      }
      switch (reply.body.status.toUpperCase()) {
        case "SUCCESSFUL":
          return {
            _tag: "authorized",
            reference: connectorReference(reference),
            amount: request.amount,
            rawStatus: reply.body.status,
            captured: true
          }
        case "PENDING": {
          const nextAction: NextAction =
            reply.body.payment_url === null || reply.body.payment_url === undefined
              ? { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage }
              : request.returnUrl === undefined
                ? { _tag: "redirect_to_url", url: reply.body.payment_url }
                : { _tag: "redirect_to_url", url: reply.body.payment_url, returnUrl: request.returnUrl }
          return {
            _tag: "requires_action",
            reference: connectorReference(reference),
            amount: request.amount,
            nextAction,
            rawStatus: reply.body.status
          }
        }
        case "FAILED": {
          const reason = reply.body.reason ?? undefined
          return yield* errorOf(failureOf(reason), reason, messageOf(reply.body))
        }
        default:
          return yield* unexpectedFrom(reply)
      }
    })

  const authorizeCard = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const missing = firstMissing(request, ["first_name", "last_name", "email", "phoneNumber", "city", "zip"])
      if (Option.isSome(missing)) {
        return yield* new ConnectorInvalidRequest({ field: missing.value })
      }
      const country = request.country ?? metadataValue(request, "country")
      if (country === undefined) {
        return yield* new ConnectorInvalidRequest({ field: "country" })
      }
      const amount = wholeAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const idempotencyKey = yield* uuidFromKey(`feexpay-request:${request.idempotencyKey}`)
      const phoneNumber = metadataValue(request, "phoneNumber") ?? metadataValue(request, "phone") ?? ""
      const body: JsonObject = {
        shop: config.shopId,
        amount: String(amount.value),
        currency: request.amount.currency,
        first_name: metadataValue(request, "first_name") ?? "",
        last_name: metadataValue(request, "last_name") ?? "",
        email: metadataValue(request, "email") ?? "",
        phoneNumber: digitsOf(phoneNumber),
        city: metadataValue(request, "city") ?? "",
        zip: metadataValue(request, "zip") ?? "",
        country,
        description: descriptionOf(request),
        callback_info: String(request.paymentId)
      }
      const reply = yield* callFeexpay(
        config,
        {
          method: "POST",
          path: "/api/transactions/public/requesttopay/init",
          body,
          headers: { "Idempotency-Key": idempotencyKey }
        },
        FeexpayCardPayment
      )
      const reference = reply.body.reference ?? idempotencyKey
      const nextAction: NextAction = request.returnUrl === undefined
        ? { _tag: "redirect_to_url", url: reply.body.payment_url }
        : { _tag: "redirect_to_url", url: reply.body.payment_url, returnUrl: request.returnUrl }
      return {
        _tag: "requires_action",
        reference: connectorReference(reference),
        amount: request.amount,
        nextAction,
        rawStatus: "INIT"
      }
    })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> => {
    switch (request.paymentMethod._tag) {
      case "mobile_money":
        return authorizeMobile(request, request.paymentMethod)
      case "card":
        return authorizeCard(request)
      default:
        return Effect.fail(new ConnectorInvalidRequest({ field: "paymentMethod" }))
    }
  }

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callFeexpay(
        config,
        { method: "GET", path: `/api/transactions/public/single/status/${encodeURIComponent(request.reference)}` },
        FeexpayPayment
      )
      const status = readingOf(reply.body)
      if (Option.isNone(status)) {
        return yield* unexpectedFrom(reply)
      }
      return { reference: request.reference, status: status.value }
    })

  const payoutBody = (
    request: PayoutRequest,
    row: FeexpayPayoutRow
  ): Effect.Effect<JsonObject, ConnectorError> => {
    const amount = wholeAmountOf(request.amount)
    if (Option.isNone(amount) || amount.value < 50) {
      return Effect.fail(new ConnectorInvalidRequest({ field: "amount" }))
    }
    const base: JsonObject = {
      phoneNumber: digitsOf(request.recipient.phoneNumber),
      amount: amount.value,
      shop: config.shopId,
      motif: payoutMotif(request.reason),
      callback_info: String(request.payoutId)
    }
    return Effect.succeed(
      row.networkName === undefined ? base : { ...base, network: row.networkName }
    )
  }

  const readPayoutStatus = (
    request: PayoutRequest,
    reference: string
  ): Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callFeexpay(
        config,
        {
          method: "GET",
          path: `/api/payouts/status/public/${encodeURIComponent(reference)}`
        },
        FeexpayPayment
      )
      return yield* payoutStatusOf(request, reference, reply.body)
    })

  const sendPayoutRequest = (
    request: PayoutRequest
  ): Effect.Effect<
    { readonly reference: string; readonly payment: FeexpayPaymentValue },
    ConnectorError,
    HttpClient.HttpClient
  > =>
    Effect.gen(function*() {
      const row = yield* payoutPath(request)
      const body = yield* payoutBody(request, row)
      const idempotencyKey = yield* uuidFromKey(`feexpay-payout:${request.payoutId}`)
      const reply = yield* callFeexpay(
        config,
        {
          method: "POST",
          path: row.path,
          body,
          headers: { "Idempotency-Key": idempotencyKey }
        },
        FeexpayPayment
      )
      const reference = reply.body.reference
      if (reference === undefined || reference === "") {
        return yield* unexpectedFrom(reply)
      }
      return { reference, payment: reply.body }
    })

  const payout = (
    request: PayoutRequest
  ): Effect.Effect<PayoutResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const sent = yield* sendPayoutRequest(request)
      switch (sent.payment.status.toUpperCase()) {
        case "SUCCESSFUL":
        case "FAILED": {
          const status = yield* payoutStatusOf(request, sent.reference, sent.payment)
          return status
        }
        default:
          // The request answer is never the final word: the status read is
          // mandatory, and it decides whether the payout is still moving.
          return yield* readPayoutStatus(request, sent.reference)
      }
    })

  const syncPayout = (
    request: PayoutSyncRequest
  ): Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (request.reference !== undefined) {
        return yield* readPayoutStatus(request, request.reference)
      }
      const sent = yield* sendPayoutRequest(request)
      return yield* readPayoutStatus(request, sent.reference)
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyFeexpayWebhook(config.webhookSecret, request)
  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      yield* verifyFeexpayWebhook(config.webhookSecret, request)
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(FeexpayWebhookBody))(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* rejectedBody(request.rawBody)
      }
      const body = decoded.value
      const payment = yield* readPayment(body.reference)
      const status = readingOf(payment)
      if (Option.isNone(status)) {
        return yield* rejectedBody(request.rawBody)
      }
      const deliveryId = request.headers[feexpayDeliveryHeader]
      const rawType = request.headers["x-feexpay-event"] ?? `transaction.${payment.status}`
      const now = yield* Clock.currentTimeMillis
      return {
        _tag: "payment",
        eventId: deliveryId ?? `${body.reference}:${payment.status}`,
        occurredAt: Schema.decodeSync(Timestamp)(new Date(now).toISOString()),
        rawType,
        reference: connectorReference(body.reference),
        status: status.value
      }
    })

  return {
    checkKeys: Option.some(Effect.asVoid(callFeexpay(config, { method: "GET", path: `/api/balance/public/getByShop/${encodeURIComponent(config.shopId)}` }, Schema.Unknown))),
    capabilities,
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    payout,
    syncPayout,
    listTransactions: (request) => listFeexpayTransactions(config, request),
    verifyWebhook,
    parseWebhook
  }
}

export const makeFeexpayLayer = (config: FeexpayConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makeFeexpayConnector(config))

const feexpayCredentialFields = [
  {
    name: "apiKey",
    key: "api-key",
    label: "API key",
    placeholder: "Paste the FeexPay API key",
    secret: true,
    optional: false
  },
  {
    name: "shopId",
    key: "shop-id",
    label: "Shop ID",
    placeholder: "Paste the FeexPay shop ID",
    secret: false,
    optional: false
  },
  {
    name: "webhookSecret",
    key: "webhook-secret",
    label: "Webhook secret",
    placeholder: "Paste the FeexPay webhook secret",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const feexpayDefinition = {
  kind: "feexpay",
  label: "FeexPay",
  logo: "feexpay",
  credentials: credentialSchemaOf(feexpayCredentialFields),
  credentialFields: feexpayCredentialFields,
  sandboxBaseUrl: feexpaySandboxBaseUrl,
  capabilities,
  payoutWallets: feexpayPayoutRows,
  make: (credentials) =>
    Effect.map(decodeConfig(FeexpayConfig, credentials), (config) => makeFeexpayConnector(config))
} satisfies ConnectorDefinition

export { FeexpayConfig, feexpayDefaults, feexpayLiveBaseUrl, feexpaySandboxBaseUrl } from "./config.ts"
export { declineCodeOf, failureOf, feexpayFailureRows, payoutFailureOf } from "./codes.ts"
export type { FeexpayFailure, FeexpayFailureRow, FeexpayPayoutFailureRow } from "./codes.ts"
export { digitsOf, moneyFrom, wholeAmountOf } from "./money.ts"
export { feexpayNetworkRows, networkCodeOf, payoutRowOf, redirectsWithUrl } from "./networks.ts"
export { feexpayDeliveryHeader, feexpaySignatureHeader, feexpayTimestampHeader, verifyFeexpayWebhook } from "./signature.ts"
export { uuidFromKey } from "./uuid.ts"
