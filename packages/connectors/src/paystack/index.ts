import { Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorInvalidRequest,
  ConnectorUnexpectedResponse
} from "@zepay/domain"
import type { ConnectorError, MobileMoneyProvider, Money, PaymentMethod } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf, modeByStart, decodeConfig } from "../definition.ts"
import type { ConnectorCredentialField, ConnectorDefinition } from "../definition.ts"
import { connectorReference, countryCode } from "../primitives.ts"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureResult,
  ConnectorCapabilities,
  RefundRequest,
  RefundResult,
  RefundSyncStatus,
  SyncRefundRequest,
  SyncRequest,
  SyncResult,
  VoidResult,
  WebhookRequest
} from "../protocol.ts"
import { callPaystack, decodeReply, isDuplicateReference, sendJson, unexpectedFrom } from "./client.ts"
import type { JsonObject } from "./client.ts"
import { declinedFrom, nextActionOf, syncStatusOf } from "./codes.ts"
import { PaystackConfig } from "./config.ts"
import { toMinorUnits, toMoney } from "./money.ts"
import { ChargeResponse, RefundListResponse, RefundResponse, VerifyResponse } from "./schemas.ts"
import type { RefundData } from "./schemas.ts"
import { parsePaystackWebhook, verifyPaystackWebhook } from "./webhook.ts"

const capabilities: ConnectorCapabilities = {
  connector: "paystack",
  methods: ["card", "mobile_money"],
  currencies: ["NGN", "GHS", "KES", "ZAR", "USD"],
  countries: [countryCode("NG"), countryCode("GH"), countryCode("KE"), countryCode("ZA")],
  captureModes: ["automatic"],
  webhook: "hmac_sha512",
  partialCapture: false,
  partialRefund: true,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false
}

const unreachable = (value: never): never => value

/**
 * Paystack references allow only alphanumerics and `-`, `.`, `=`; every domain id
 * uses `_`, so the derived reference is sanitized once here and asserted as the
 * outgoing `reference` in the tests.
 */
const paystackReference = (value: string): string => value.replaceAll(/[^A-Za-z0-9.-]/g, "-")

const chargeReferenceOf = (request: AuthorizeRequest): string =>
  paystackReference(`zp-${request.paymentId}-${request.idempotencyKey}`)

/** Paystack reports these while the transaction is in flight; none means authorized. */
const pendingChargeStatuses: ReadonlySet<string> = new Set(["pending", "ongoing", "processing", "queued"])

const feeOf = (
  amount: number | undefined,
  currency: string | undefined
): Option.Option<Money> =>
  amount === undefined || currency === undefined ? Option.none() : toMoney(amount, currency)

const refundReferenceOf = (request: RefundRequest): string => paystackReference(`zp-${request.refundId}`)

const metadataOf = (request: AuthorizeRequest): JsonObject =>
  Object.keys(request.metadata).length === 0 ? {} : { metadata: request.metadata }

type MethodBody =
  | { readonly _tag: "body"; readonly body: JsonObject }
  | { readonly _tag: "invalid"; readonly field: string }

const paystackMobileProviderOf = (provider: MobileMoneyProvider): Option.Option<string> => {
  switch (provider) {
    case "mtn":
      return Option.some("mtn")
    case "mpesa":
      return Option.some("mpesa")
    default:
      return Option.none()
  }
}

const methodBodyOf = (method: PaymentMethod): MethodBody => {
  switch (method._tag) {
    case "card":
      // Paystack charges a saved card by its authorization code; the domain token
      // resolves to one in the vault that sits outside this adapter.
      return { _tag: "body", body: { authorization_code: method.token } }
    case "mobile_money": {
      const provider = paystackMobileProviderOf(method.provider)
      return Option.isNone(provider)
        ? { _tag: "invalid", field: "paymentMethod.provider" }
        : { _tag: "body", body: { mobile_money: { phone: method.phoneNumber, provider: provider.value } } }
    }
    case "bank_transfer":
    case "wallet_redirect":
      return { _tag: "invalid", field: "paymentMethod" }
    default:
      return unreachable(method)
  }
}

/**
 * Paystack queues a refund and can answer `pending`, while `RefundResult` only
 * models a refund the provider accepted. The provider status travels in
 * `rawStatus` and `syncRefund` reports when the money actually moved.
 */

const refundedOf = (
  paymentReference: RefundRequest["reference"],
  data: RefundData
): Effect.Effect<RefundResult, ConnectorUnexpectedResponse> =>
  Option.match(toMoney(data.amount, data.currency), {
    onNone: () =>
      Effect.fail(
        new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `refund ${String(data.id)} reported ${data.currency} ${data.amount}`
        })
      ),
    onSome: (amount): Effect.Effect<RefundResult, ConnectorUnexpectedResponse> =>
      Effect.succeed({
        _tag: "refunded",
        reference: paymentReference,
        refundReference: connectorReference(String(data.id)),
        amount,
        rawStatus: data.status
      })
  })

/**
 * Paystack captures a card charge when it approves it, so there is never a held
 * authorization to capture or void. The request is refused instead of being sent
 * to an endpoint that would reject it with a less specific error.
 */
const capture = (): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const voidAuthorization = (): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

export const makePaystackConnector = (config: PaystackConfig): ConnectorShape => {
  /** A retried attempt reuses its reference, so Paystack answers the duplicate and the original charge is read back instead. */
  const authorizedByReplay = (
    request: AuthorizeRequest,
    reference: string
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPaystack(
        config,
        { method: "GET", path: `/transaction/verify/${encodeURIComponent(reference)}` },
        VerifyResponse
      )
      const data = reply.body.data
      if (!reply.body.status) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      if (data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      const fee = feeOf(data.fees, data.currency)
      if (data.status === "success") {
        const amount = Option.getOrElse(toMoney(data.amount ?? 0, data.currency ?? ""), () => request.amount)
        return {
          _tag: "authorized",
          reference: connectorReference(data.reference),
          amount,
          rawStatus: data.status,
          captured: true,
          ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
        }
      }
      if (pendingChargeStatuses.has(data.status)) {
        return {
          _tag: "authorized",
          reference: connectorReference(data.reference),
          amount: request.amount,
          rawStatus: data.status,
          pending: true,
          ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
        }
      }
      if (data.status === "failed") {
        const code = data.gateway_response_code ?? data.gateway_response ?? data.message ?? data.status
        return yield* declinedFrom(code, data.message ?? data.gateway_response ?? data.status)
      }
      return yield* unexpectedFrom(reply)
    })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const email = Option.fromNullishOr(request.metadata["email"] ?? config.defaultEmail)
      if (Option.isNone(email)) {
        return yield* new ConnectorInvalidRequest({ field: "metadata.email" })
      }
      const amount = toMinorUnits(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const methodBody = methodBodyOf(request.paymentMethod)
      if (methodBody._tag === "invalid") {
        return yield* new ConnectorInvalidRequest({ field: methodBody.field })
      }
      const reference = chargeReferenceOf(request)
      const body = {
        email: email.value,
        amount: amount.value,
        currency: request.amount.currency,
        reference,
        ...metadataOf(request),
        ...methodBody.body
      }
      const sent = yield* sendJson(config, { method: "POST", path: "/charge", body })
      if (isDuplicateReference(sent)) {
        return yield* authorizedByReplay(request, reference)
      }
      const reply = yield* decodeReply(sent, ChargeResponse)
      const data = reply.body.data
      if (!reply.body.status) {
        const code = data?.gateway_response_code ?? data?.gateway_response ?? reply.body.message ?? ""
        return yield* declinedFrom(code, data?.message ?? reply.body.message ?? code)
      }
      if (data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      if (data.currency !== undefined && data.currency !== request.amount.currency) {
        return yield* unexpectedFrom(reply)
      }
      if (pendingChargeStatuses.has(data.status)) {
        return {
          _tag: "authorized",
          reference: connectorReference(data.reference),
          amount: request.amount,
          rawStatus: data.status,
          pending: true
        }
      }
      switch (data.status) {
        case "success":
          return {
            _tag: "authorized",
            reference: connectorReference(data.reference),
            amount: request.amount,
            rawStatus: data.status,
            captured: true
          }
        case "failed":
        case "timeout":
        case "abandoned":
        case "reversed": {
          const code = data.gateway_response_code ?? data.gateway_response ?? data.message ?? data.status
          return yield* declinedFrom(code, data.message ?? data.gateway_response ?? data.status)
        }
        default: {
          const nextAction = nextActionOf(data.status, data.display_text, data.url, request.returnUrl)
          if (Option.isNone(nextAction)) {
            return yield* unexpectedFrom(reply)
          }
          return {
            _tag: "requires_action",
            reference: connectorReference(data.reference),
            amount: request.amount,
            nextAction: nextAction.value,
            rawStatus: data.status
          }
        }
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPaystack(
        config,
        { method: "GET", path: `/transaction/verify/${encodeURIComponent(request.reference)}` },
        VerifyResponse
      )
      const data = reply.body.data
      if (!reply.body.status) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      if (data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      const status = syncStatusOf(data.status, {
        amount: data.amount,
        currency: data.currency,
        gatewayResponse: data.gateway_response,
        gatewayResponseCode: data.gateway_response_code,
        message: data.message,
        displayText: data.display_text,
        url: data.url
      })
      if (Option.isNone(status)) {
        return yield* unexpectedFrom(reply)
      }
      const fee = feeOf(data.fees, data.currency)
      return {
        reference: connectorReference(data.reference),
        status: status.value,
        ...(Option.isSome(fee) ? { fee: fee.value } : undefined)
      }
    })

  const refundsByReference = (
    reference: string
  ): Effect.Effect<Option.Option<RefundData>, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPaystack(
        config,
        { method: "GET", path: `/refund?reference=${encodeURIComponent(reference)}` },
        RefundListResponse
      )
      const entries = reply.body.data ?? []
      return Option.fromNullishOr(entries.find((entry) => entry.reference === reference))
    })

  const refund = (request: RefundRequest): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const amount = toMinorUnits(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const reference = refundReferenceOf(request)
      const merchantNote = request.reason === undefined ? {} : { merchant_note: request.reason }
      const body = {
        transaction: request.reference,
        amount: amount.value,
        currency: request.amount.currency,
        reference,
        ...merchantNote
      }
      const sent = yield* sendJson(config, { method: "POST", path: "/refund", body })
      if (sent.status === 409) {
        const existing = yield* refundsByReference(reference)
        if (Option.isNone(existing)) {
          return yield* new ConnectorInvalidRequest({ field: "refundId" })
        }
        return yield* refundedOf(request.reference, existing.value)
      }
      const reply = yield* decodeReply(sent, RefundResponse)
      const data = reply.body.data
      if (!reply.body.status) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      if (data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      return yield* refundedOf(request.reference, data)
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPaystack(
        config,
        { method: "GET", path: `/refund/${encodeURIComponent(request.refundReference)}` },
        RefundResponse
      )
      const data = reply.body.data
      if (!reply.body.status) {
        return yield* new ConnectorInvalidRequest({ field: "refundReference" })
      }
      if (data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      switch (data.status) {
        case "processed":
          return yield* Option.match(toMoney(data.amount, data.currency), {
            onNone: () => Effect.fail(unexpectedFrom(reply)),
            onSome: (amount): Effect.Effect<RefundSyncStatus, ConnectorUnexpectedResponse> =>
              Effect.succeed({ _tag: "succeeded", amount, rawStatus: data.status })
          })
        case "pending":
        case "processing":
        case "needs-attention":
          return { _tag: "pending", rawStatus: data.status }
        case "failed":
          return {
            _tag: "failed",
            error: declinedFrom("failed", `Paystack refund ${String(data.id)} failed`),
            rawStatus: data.status
          }
        default:
          return yield* unexpectedFrom(reply)
      }
    })

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyPaystackWebhook(config.secretKey, request)

  return {
    checkKeys: Option.some(Effect.asVoid(callPaystack(config, { method: "GET", path: "/balance" }, Schema.Unknown))),
    capabilities,
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    verifyWebhook,
    parseWebhook: (request: WebhookRequest) => parsePaystackWebhook(config.secretKey, request)
  }
}

export const makePaystackLayer = (config: PaystackConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makePaystackConnector(config))

const paystackCredentialFields = [
  {
    name: "secretKey",
    key: "api-key",
    label: "Secret key",
    placeholder: "Paste the Paystack secret key",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const paystackDefinition = {
  kind: "paystack",
  label: "Paystack",
  logo: "paystack",
  credentials: credentialSchemaOf(paystackCredentialFields),
  credentialFields: paystackCredentialFields,
  keysMode: modeByStart(/^sk_test_/u, /^sk_live_/u),
  capabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(PaystackConfig, credentials), (config) => makePaystackConnector(config))
} satisfies ConnectorDefinition

export { PaystackConfig, paystackBaseUrl, paystackDefaults } from "./config.ts"
export { declineCodeOf, paystackDeclineRows } from "./codes.ts"
export type { PaystackDeclineRow } from "./codes.ts"
