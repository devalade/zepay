import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorInvalidRequest,
  ConnectorUnexpectedResponse,
  Timestamp
} from "@zepay/domain"
import type { ConnectorError, DeclineCode, NextAction } from "@zepay/domain"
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
  RefundResult,
  RefundSyncStatus,
  SyncRequest,
  SyncResult,
  VoidResult,
  WebhookEvent,
  WebhookRequest
} from "../protocol.ts"
import { callFedapay, decodeReply, sendJson, unexpectedFrom } from "./client.ts"
import type { JsonValue, RawReply } from "./client.ts"
import { FedapayConfig, fedapaySandboxBaseUrl } from "./config.ts"
import { digitsOf, amountOf, feeOf, wholeAmountOf } from "./money.ts"
import { modeOf } from "./modes.ts"
import { verifyFedapayWebhook } from "./webhook.ts"
import {
  FedapayToken,
  FedapayTransactionAnswer,
  FedapayWebhookBody,
  lastErrorTextOf,
  transactionOf
} from "./wire.ts"
import type { FedapayTransaction } from "./wire.ts"

const capabilities: ConnectorCapabilities = {
  connector: "fedapay",
  methods: ["card", "mobile_money", "wallet_redirect"],
  currencies: ["XOF"],
  countries: ["BJ", "TG", "CI", "SN", "NE", "GN", "ML", "BF"].map(countryCode),
  captureModes: ["automatic"],
  webhook: "hmac_sha256",
  partialCapture: false,
  partialRefund: false,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false
}

const mobileConfirmationMessage = "Confirm the payment on your phone to complete this payment"

interface TransactionBody {
  [key: string]: JsonValue
  description: string
  amount: number
  currency: { iso: string }
  merchant_reference: string
  callback_url?: string
  customer?: { phone_number: { number: string; country: string } }
}

const declineCodeOf = (transaction: FedapayTransaction): DeclineCode =>
  lastErrorTextOf(transaction).toLowerCase().includes("insufficient") ? "insufficient_funds" : "generic_decline"

const syncStatusOf = (transaction: FedapayTransaction): Option.Option<ConnectorSyncStatus> => {
  const rawStatus = transaction.status
  switch (rawStatus.toLowerCase()) {
    case "approved":
    case "transferred":
    case "refunded":
      return Option.map(
        amountOf(transaction),
        (amount): ConnectorSyncStatus => ({ _tag: "captured", amount, rawStatus })
      )
    case "pending":
      return Option.some({ _tag: "pending", rawStatus })
    case "declined":
    case "canceled":
      return Option.some({
        _tag: "declined",
        declineCode: declineCodeOf(transaction),
        rawCode: rawStatus,
        rawMessage: lastErrorTextOf(transaction) || `FedaPay ${rawStatus}`
      })
    case "expired":
      return Option.some({
        _tag: "declined",
        declineCode: "generic_decline",
        rawCode: rawStatus,
        rawMessage: lastErrorTextOf(transaction) || "FedaPay expired the transaction"
      })
    default:
      return Option.none()
  }
}

const duplicateFragments: ReadonlyArray<string> = ["reference", "référence", "duplicate", "already", "existe"]

const isDuplicateReference = (reply: RawReply): boolean => {
  if (reply.status === 409) {
    return true
  }
  if (reply.status !== 400) {
    return false
  }
  const text = reply.text.toLowerCase()
  return duplicateFragments.some((fragment) => text.includes(fragment))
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

export const makeFedapayConnector = (config: FedapayConfig): ConnectorShape => {
  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const amount = wholeAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const method = request.paymentMethod
      const country = Option.fromNullishOr(request.country)
      const body: TransactionBody = {
        description: request.description ?? `Payment ${request.paymentId}`,
        amount: amount.value,
        currency: { iso: request.amount.currency },
        merchant_reference: request.idempotencyKey
      }
      if (request.returnUrl !== undefined) {
        body.callback_url = request.returnUrl
      }
      if (method._tag === "mobile_money" && Option.isSome(country)) {
        body.customer = {
          phone_number: {
            number: digitsOf(method.phoneNumber),
            country: country.value
          }
        }
      }
      const sent = yield* sendJson(config, { method: "POST", path: "/transactions", body })
      const transactionReply = isDuplicateReference(sent)
        ? yield* callFedapay(
            config,
            { method: "GET", path: `/transactions/merchant/${encodeURIComponent(request.idempotencyKey)}` },
            FedapayTransactionAnswer
          )
        : yield* decodeReply(sent, FedapayTransactionAnswer)
      const transaction = transactionOf(transactionReply.body)
      const transactionId = String(transaction.id)
      const tokenReply = yield* callFedapay(
        config,
        { method: "POST", path: `/transactions/${encodeURIComponent(transactionId)}/token` },
        FedapayToken
      )
      if (method._tag === "mobile_money" && Option.isSome(country)) {
        const mode = modeOf(method.provider, country.value)
        if (Option.isSome(mode)) {
          yield* callFedapay(
            config,
            {
              method: "POST",
              path: `/transactions/${mode.value}`,
              body: {
                token: tokenReply.body.token,
                phone_number: { number: digitsOf(method.phoneNumber), country: country.value }
              }
            },
            Schema.Unknown
          )
          const fee = feeOf(transaction)
          return {
            _tag: "requires_action",
            reference: connectorReference(transactionId),
            amount: request.amount,
            nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
            rawStatus: transaction.status,
            ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
          }
        }
      }
      const nextAction: NextAction = request.returnUrl === undefined
        ? { _tag: "redirect_to_url", url: tokenReply.body.url }
        : { _tag: "redirect_to_url", url: tokenReply.body.url, returnUrl: request.returnUrl }
      const fee = feeOf(transaction)
      return {
        _tag: "requires_action",
        reference: connectorReference(transactionId),
        amount: request.amount,
        nextAction,
        rawStatus: transaction.status,
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callFedapay(
        config,
        { method: "GET", path: `/transactions/${encodeURIComponent(request.reference)}` },
        FedapayTransactionAnswer
      )
      const transaction = transactionOf(reply.body)
      const status = syncStatusOf(transaction)
      if (Option.isNone(status)) {
        return yield* unexpectedFrom(reply)
      }
      const fee = feeOf(transaction)
      return {
        reference: request.reference,
        status: status.value,
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyFedapayWebhook(config.webhookSecret, request)

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      yield* verifyFedapayWebhook(config.webhookSecret, request)
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(FedapayWebhookBody))(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* rejectedBody(request.rawBody)
      }
      const body = decoded.value
      const id = body.entity?.id ?? body.data?.id ?? body.transaction_id ?? body.id
      if (id === undefined) {
        return yield* rejectedBody(request.rawBody)
      }
      const transactionId = String(id)
      const reply = yield* callFedapay(
        config,
        { method: "GET", path: `/transactions/${encodeURIComponent(transactionId)}` },
        FedapayTransactionAnswer
      )
      const transaction = transactionOf(reply.body)
      const status = syncStatusOf(transaction)
      if (Option.isNone(status)) {
        return yield* unexpectedFrom(reply)
      }
      const created = body.entity?.created_at ?? body.data?.created_at ?? body.created_at ?? transaction.created_at
      const now = yield* Clock.currentTimeMillis
      const occurredAt = Option.getOrElse(
        Schema.decodeUnknownOption(Timestamp)(created ?? ""),
        () => Schema.decodeSync(Timestamp)(new Date(now).toISOString())
      )
      return {
        _tag: "payment",
        eventId: body.id === undefined ? `${body.name}:${transactionId}` : String(body.id),
        occurredAt,
        rawType: body.name,
        reference: connectorReference(transactionId),
        status: status.value
      }
    })

  return {
    checkKeys: Option.some(Effect.asVoid(callFedapay(config, { method: "GET", path: "/balances" }, Schema.Unknown))),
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

export const makeFedapayLayer = (config: FedapayConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makeFedapayConnector(config))

const fedapayCredentialFields = [
  {
    name: "secretKey",
    key: "api-key",
    label: "Secret key",
    placeholder: "Paste the FedaPay secret key",
    secret: true,
    optional: false
  },
  {
    name: "webhookSecret",
    key: "webhook-secret",
    label: "Webhook secret",
    placeholder: "Paste the FedaPay endpoint secret",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const fedapayDefinition = {
  kind: "fedapay",
  label: "FedaPay",
  logo: "fedapay",
  credentials: credentialSchemaOf(fedapayCredentialFields),
  credentialFields: fedapayCredentialFields,
  sandboxBaseUrl: fedapaySandboxBaseUrl,
  capabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(FedapayConfig, credentials), (config) => makeFedapayConnector(config))
} satisfies ConnectorDefinition

export { FedapayConfig, fedapayDefaults, fedapayLiveBaseUrl, fedapaySandboxBaseUrl } from "./config.ts"
export { fedapayModeRows, modeOf } from "./modes.ts"
export { amountOf, digitsOf, wholeAmountOf } from "./money.ts"
export { fedapaySignatureHeader, verifyFedapayWebhook } from "./webhook.ts"
export { FedapayTransactionAnswer, transactionOf } from "./wire.ts"
