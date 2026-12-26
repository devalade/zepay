import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorInvalidRequest,
  ConnectorUnexpectedResponse,
  Timestamp
} from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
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
import { callPayplus, unexpectedFrom } from "./client.ts"
import { payplusCallbackUrlOf, PayplusConfig } from "./config.ts"
import { moneyFrom, wholeAmountOf } from "./money.ts"
import { PayplusAnswer, PayplusConfirm, PayplusWebhookJson } from "./wire.ts"
import type { PayplusConfirm as PayplusConfirmValue } from "./wire.ts"

const capabilities: ConnectorCapabilities = {
  connector: "payplus",
  methods: ["mobile_money", "card", "wallet_redirect"],
  currencies: ["XOF"],
  countries: ["BJ", "TG", "BF", "CI"].map(countryCode),
  captureModes: ["automatic"],
  webhook: "none",
  partialCapture: false,
  partialRefund: false,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false
}

const successCode = "00"

const confirmPathOf = (token: string): string =>
  `/pay/v01/redirect/checkout-invoice/confirm/?invoiceToken=${encodeURIComponent(token)}`

const storeNameOf = (request: AuthorizeRequest): string => {
  const name = request.metadata["merchant_name"]
  return name === undefined || name === "" ? "Zepay" : name
}

const amountOf = (confirm: PayplusConfirmValue): Option.Option<ConnectorSyncStatus> => {
  const value = confirm.montant ?? confirm.amount
  const currency = confirm.devise ?? confirm.currency
  if (value === null || value === undefined || currency === null || currency === undefined) {
    return Option.none()
  }
  return Option.map(
    moneyFrom(value, currency),
    (amount): ConnectorSyncStatus => ({ _tag: "captured", amount, rawStatus: confirm.description ?? "completed" })
  )
}

const statusOf = (confirm: PayplusConfirmValue): Option.Option<ConnectorSyncStatus> => {
  const description = (confirm.description ?? "").toLowerCase()
  switch (description) {
    case "completed":
      return amountOf(confirm)
    case "pending":
      return Option.some({ _tag: "pending", rawStatus: confirm.description ?? "pending" })
    case "notcompleted":
      return Option.some({
        _tag: "declined",
        declineCode: "generic_decline",
        rawCode: "notcompleted",
        rawMessage: confirm.response_text ?? confirm.description ?? "PayPlus did not complete the payment"
      })
    default:
      return Option.none()
  }
}

const capture = (): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const voidAuthorization = (): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const refund = (): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "refund" }))

const syncRefund = (): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "refund" }))

const tokenOf = (rawBody: string): Option.Option<string> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(PayplusWebhookJson))(rawBody)
  if (Option.isSome(decoded)) {
    const token = decoded.value.token ?? decoded.value.invoiceToken
    return token === null || token === undefined || token === "" ? Option.none() : Option.some(token)
  }
  const form = new URLSearchParams(rawBody)
  const token = form.get("token") ?? form.get("invoiceToken")
  return token === null || token === "" ? Option.none() : Option.some(token)
}

const verifyWebhook = (): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> => Effect.void

export const makePayplusConnector = (config: PayplusConfig): ConnectorShape => {
  const confirm = (
    token: string
  ): Effect.Effect<PayplusConfirmValue, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPayplus(
        config,
        { method: "POST", path: confirmPathOf(token) },
        PayplusConfirm
      )
      if (reply.body.response_code !== successCode) {
        return yield* new ConnectorUnexpectedResponse({
          status: reply.status,
          bodySnippet: reply.body.description ?? reply.body.response_text ?? reply.body.response_code
        })
      }
      return reply.body
    })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (request.returnUrl === undefined) {
        return yield* new ConnectorInvalidRequest({ field: "returnUrl" })
      }
      const amount = wholeAmountOf(request.amount)
      if (Option.isNone(amount)) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const description = request.description ?? `Payment ${request.paymentId}`
      const item = {
        name: description,
        description,
        quantity: 1,
        unit_price: amount.value,
        total_price: amount.value
      }
      const body = {
        commande: {
          invoice: {
            items: [item],
            total_amount: amount.value,
            devise: request.amount.currency.toLowerCase(),
            description
          },
          store: { name: storeNameOf(request) },
          actions: {
            cancel_url: request.returnUrl,
            return_url: request.returnUrl,
            callback_url: payplusCallbackUrlOf(request.connectorAccountId)
          },
          custom_data: { payment_id: String(request.paymentId) }
        }
      }
      const reply = yield* callPayplus(
        config,
        { method: "POST", path: "/pay/v01/redirect/checkout-invoice/create", body },
        PayplusAnswer
      )
      if (reply.body.response_code !== successCode) {
        return yield* new ConnectorInvalidRequest({ field: "response_code" })
      }
      const token = reply.body.token
      const url = reply.body.response_text
      if (token === null || token === undefined || token === "" || url === null || url === undefined || url === "") {
        return yield* unexpectedFrom(reply)
      }
      return {
        _tag: "requires_action",
        reference: connectorReference(token),
        amount: request.amount,
        nextAction: { _tag: "redirect_to_url", url, returnUrl: request.returnUrl },
        rawStatus: reply.body.response_code
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const confirmBody = yield* confirm(request.reference)
      const status = statusOf(confirmBody)
      if (Option.isNone(status)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `PayPlus reported ${confirmBody.description ?? "no description"}`
        })
      }
      return { reference: request.reference, status: status.value }
    })

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const token = tokenOf(request.rawBody)
      if (Option.isNone(token)) {
        return yield* new ConnectorInvalidRequest({ field: "token" })
      }
      const confirmBody = yield* confirm(token.value)
      const status = statusOf(confirmBody)
      if (Option.isNone(status)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `PayPlus reported ${confirmBody.description ?? "no description"}`
        })
      }
      const now = yield* Clock.currentTimeMillis
      return {
        _tag: "payment",
        eventId: `${token.value}:${confirmBody.description ?? "unknown"}`,
        occurredAt: Schema.decodeSync(Timestamp)(new Date(now).toISOString()),
        rawType: `checkout.${confirmBody.description ?? "unknown"}`,
        reference: connectorReference(token.value),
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

export const makePayplusLayer = (config: PayplusConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makePayplusConnector(config))

const payplusCredentialFields = [
  {
    name: "apiKey",
    key: "api-key",
    label: "API key",
    placeholder: "Paste the PayPlus API key",
    secret: true,
    optional: false
  },
  {
    name: "token",
    key: "webhook-secret",
    label: "Token",
    placeholder: "Paste the PayPlus token",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const payplusDefinition = {
  kind: "payplus",
  label: "PayPlus Africa",
  logo: "payplus",
  credentials: credentialSchemaOf(payplusCredentialFields),
  credentialFields: payplusCredentialFields,
  capabilities,
  make: (credentials) =>
    Effect.map(decodeConfig(PayplusConfig, credentials), (config) => makePayplusConnector(config))
} satisfies ConnectorDefinition

export {
  PayplusConfig,
  payplusCallbackBaseUrl,
  payplusCallbackUrlOf,
  payplusDefaults,
  payplusLiveBaseUrl
} from "./config.ts"
export { moneyFrom, wholeAmountOf } from "./money.ts"
