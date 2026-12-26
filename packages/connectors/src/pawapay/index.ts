import { Clock, Effect, Layer, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse,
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
  PayoutFailureCode,
  PayoutRequest,
  PayoutResult,
  PayoutSyncRequest,
  PayoutSyncResult,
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
import { callPawapay, decodeReply, sendJson, unexpectedFrom } from "./client.ts"
import type { JsonObject } from "./client.ts"
import { declineCodeOf, failureOf, payoutFailureOf, refundFailureOf } from "./codes.ts"
import type { PawapayFailure } from "./codes.ts"
import { PawapayConfig, pawapaySandboxBaseUrl } from "./config.ts"
import { digitsOf, majorAmountOf, moneyFrom } from "./money.ts"
import { countryFor, pawapayProviderRows, providerCodeOf } from "./providers.ts"
import { verifyPawapayWebhook } from "./signature.ts"
import { uuidFromKey } from "./uuid.ts"
import {
  PawapayDepositAnswer,
  PawapayDepositRead,
  PawapayPayoutAnswer,
  PawapayPayoutRead,
  PawapayPublicKeys,
  PawapayRefundAnswer,
  PawapayRefundRead,
  PawapayWebhookBody
} from "./wire.ts"
import type { PawapayDeposit, PawapayPayout, PawapayRefund } from "./wire.ts"

const payoutCurrencies = ["XOF", "XAF", "GHS", "KES", "NGN", "RWF", "UGX", "ZMW"] as const

const payoutCountries = ["BJ", "CI", "SN", "BF", "CM", "GH", "KE", "NG", "RW", "UG", "ZM"]

const capabilities: ConnectorCapabilities = {
  connector: "pawapay",
  methods: ["mobile_money"],
  currencies: [...payoutCurrencies],
  countries: payoutCountries.map(countryCode),
  captureModes: ["automatic"],
  webhook: "asymmetric_signature",
  partialCapture: false,
  partialRefund: true,
  multipleCapture: false,
  voidAuthorization: false,
  sync: true,
  networkTokens: false,
  payouts: {
    currencies: [...payoutCurrencies],
    countries: payoutCountries.map(countryCode)
  }
}

const mobileConfirmationMessage = "Confirm the payment on your phone to complete this payment"

const errorOf = (failure: PawapayFailure, rawCode: string, rawMessage: string): ConnectorError => {
  switch (failure._tag) {
    case "declined":
      return new ConnectorDeclined({ declineCode: failure.declineCode, rawCode, rawMessage })
    case "invalid":
      return new ConnectorInvalidRequest({ field: failure.field })
    case "unavailable":
      return new ConnectorUnavailable({ status: 503 })
    case "auth":
      return new ConnectorAuthFailed()
    case "pending":
      return new ConnectorUnexpectedResponse({ status: 200, bodySnippet: `${rawCode} ${rawMessage}` })
  }
}

const customerMessageOf = (description: string | undefined): string | undefined => {
  if (description === undefined) {
    return undefined
  }
  const cleaned = description
    .replaceAll(/[^A-Za-z0-9 ]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
  return cleaned.length >= 4 && cleaned.length <= 22 ? cleaned : undefined
}

type DepositReading =
  | { readonly _tag: "completed"; readonly amount: Option.Option<Money>; readonly rawStatus: string }
  | { readonly _tag: "pending"; readonly rawStatus: string }
  | {
      readonly _tag: "failed"
      readonly rawCode: string
      readonly rawMessage: string
      readonly failure: PawapayFailure
    }

const readingOf = (deposit: PawapayDeposit): Option.Option<DepositReading> => {
  switch (deposit.status) {
    case "COMPLETED":
      return Option.some({
        _tag: "completed",
        amount: deposit.amount === null || deposit.amount === undefined || deposit.currency === null ||
            deposit.currency === undefined
          ? Option.none()
          : moneyFrom(deposit.amount, deposit.currency),
        rawStatus: deposit.status
      })
    case "ACCEPTED":
    case "PROCESSING":
    case "IN_RECONCILIATION":
      return Option.some({ _tag: "pending", rawStatus: deposit.status })
    case "FAILED": {
      const rawCode = deposit.failureReason?.failureCode ?? "UNKNOWN_ERROR"
      return Option.some({
        _tag: "failed",
        rawCode,
        rawMessage: deposit.failureReason?.failureMessage ?? rawCode,
        failure: failureOf(rawCode)
      })
    }
    default:
      return Option.none()
  }
}

const syncStatusOf = (reading: DepositReading): Option.Option<ConnectorSyncStatus> => {
  switch (reading._tag) {
    case "completed":
      return Option.map(
        reading.amount,
        (amount): ConnectorSyncStatus => ({ _tag: "captured", amount, rawStatus: reading.rawStatus })
      )
    case "pending":
      return Option.some({ _tag: "pending", rawStatus: reading.rawStatus })
    case "failed":
      return reading.failure._tag === "pending"
        ? Option.some({ _tag: "pending", rawStatus: reading.rawCode })
        : Option.some({
          _tag: "declined",
          declineCode: declineCodeOf(reading.rawCode),
          rawCode: reading.rawCode,
          rawMessage: reading.rawMessage
        })
  }
}

const rejectedBody = (rawBody: string): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: 400, bodySnippet: rawBody.slice(0, 200) })

const refundedFrom = (
  request: RefundRequest,
  refundId: string,
  refund: PawapayRefund
): Effect.Effect<RefundResult, ConnectorError> => {
  switch (refund.status) {
    case "COMPLETED": {
      const amount = refund.amount === null || refund.amount === undefined || refund.currency === null ||
          refund.currency === undefined
        ? Option.none()
        : moneyFrom(refund.amount, refund.currency)
      if (Option.isNone(amount)) {
        return Effect.fail(
          new ConnectorUnexpectedResponse({
            status: 200,
            bodySnippet: `refund ${refundId} reported ${refund.status}`
          })
        )
      }
      return Effect.succeed({
        _tag: "refunded",
        reference: request.reference,
        refundReference: connectorReference(refundId),
        amount: amount.value,
        rawStatus: refund.status
      })
    }
    case "ACCEPTED":
    case "PROCESSING":
    case "IN_RECONCILIATION":
      return Effect.succeed({
        _tag: "refunded",
        reference: request.reference,
        refundReference: connectorReference(refundId),
        amount: request.amount,
        rawStatus: refund.status
      })
    case "FAILED": {
      const rawCode = refund.failureReason?.failureCode ?? "UNKNOWN_ERROR"
      const rawMessage = refund.failureReason?.failureMessage ?? rawCode
      const failure = refundFailureOf(rawCode)
      if (failure._tag === "pending") {
        return Effect.succeed({
          _tag: "refunded",
          reference: request.reference,
          refundReference: connectorReference(refundId),
          amount: request.amount,
          rawStatus: rawCode
        })
      }
      return Effect.fail(errorOf(failure, rawCode, rawMessage))
    }
    default:
      return Effect.fail(
        new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `refund ${refundId} reported ${refund.status}`
        })
      )
  }
}

const capture = (): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const voidAuthorization = (): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
  Effect.fail(new ConnectorInvalidRequest({ field: "captureMode" }))

const payoutIdOf = (request: PayoutRequest): Effect.Effect<string> =>
  uuidFromKey(`pawapay-payout:${request.payoutId}`)

type PayoutReading =
  | { readonly _tag: "accepted"; readonly rawStatus: string }
  | { readonly _tag: "succeeded"; readonly amount: Money; readonly rawStatus: string }
  | {
      readonly _tag: "failed"
      readonly code: PayoutFailureCode
      readonly rawCode: string
      readonly rawMessage: string
      readonly rawStatus: string
    }

const payoutReadingOf = (payout: PawapayPayout, fallback: Money): Option.Option<PayoutReading> => {
  switch (payout.status) {
    case "COMPLETED": {
      const amount = payout.amount === null || payout.amount === undefined || payout.currency === null ||
          payout.currency === undefined
        ? Option.some(fallback)
        : moneyFrom(payout.amount, payout.currency)
      return Option.map(amount, (value) => ({
        _tag: "succeeded" as const,
        amount: value,
        rawStatus: payout.status
      }))
    }
    case "ACCEPTED":
    case "ENQUEUED":
    case "PROCESSING":
    case "IN_RECONCILIATION":
      return Option.some({ _tag: "accepted", rawStatus: payout.status })
    case "FAILED": {
      const rawCode = payout.failureReason?.failureCode ?? "UNKNOWN_ERROR"
      return Option.some({
        _tag: "failed",
        code: payoutFailureOf(rawCode),
        rawCode,
        rawMessage: payout.failureReason?.failureMessage ?? rawCode,
        rawStatus: payout.status
      })
    }
    default:
      return Option.none()
  }
}

const payoutResultOf = (reading: PayoutReading, reference: string, fallback: Money): PayoutResult => {
  switch (reading._tag) {
    case "accepted":
      return {
        _tag: "accepted",
        reference: connectorReference(reference),
        amount: fallback,
        rawStatus: reading.rawStatus
      }
    case "succeeded":
      return {
        _tag: "succeeded",
        reference: connectorReference(reference),
        amount: reading.amount,
        rawStatus: reading.rawStatus
      }
    case "failed":
      return {
        _tag: "failed",
        code: reading.code,
        rawCode: reading.rawCode,
        rawMessage: reading.rawMessage
      }
  }
}

const payoutSyncResultOf = (
  reading: PayoutReading,
  reference: string,
  fallback: Money
): PayoutSyncResult => {
  switch (reading._tag) {
    case "accepted":
      return {
        _tag: "accepted",
        reference: connectorReference(reference),
        amount: fallback,
        rawStatus: reading.rawStatus
      }
    case "succeeded":
      return {
        _tag: "succeeded",
        reference: connectorReference(reference),
        amount: reading.amount,
        rawStatus: reading.rawStatus
      }
    case "failed":
      return {
        _tag: "failed",
        code: reading.code,
        rawCode: reading.rawCode,
        rawMessage: reading.rawMessage
      }
  }
}

const payoutRecipient = (
  request: PayoutRequest
): Effect.Effect<{ readonly phoneNumber: string; readonly provider: string }, ConnectorError> => {
  const country = countryCode(request.recipient.country)
  const provider = providerCodeOf(request.recipient.network, country)
  if (Option.isNone(provider)) {
    return Effect.fail(new ConnectorInvalidRequest({ field: "recipient.network" }))
  }
  return Effect.succeed({ phoneNumber: digitsOf(request.recipient.phoneNumber), provider: provider.value })
}

export const makePawapayConnector = (config: PawapayConfig): ConnectorShape => {
  const readDeposit = (
    depositId: string
  ): Effect.Effect<Option.Option<PawapayDeposit>, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPawapay(
        config,
        { method: "GET", path: `/v2/deposits/${encodeURIComponent(depositId)}` },
        PawapayDepositRead
      )
      if (reply.body.status === "NOT_FOUND") {
        return Option.none()
      }
      if (reply.body.data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      return Option.some(reply.body.data)
    })

  const readRefund = (
    refundId: string
  ): Effect.Effect<Option.Option<PawapayRefund>, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPawapay(
        config,
        { method: "GET", path: `/v2/refunds/${encodeURIComponent(refundId)}` },
        PawapayRefundRead
      )
      if (reply.body.status === "NOT_FOUND") {
        return Option.none()
      }
      if (reply.body.data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      return Option.some(reply.body.data)
    })

  const authorizeFromDeposit = (
    depositId: string,
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const deposit = yield* readDeposit(depositId)
      if (Option.isNone(deposit)) {
        return yield* new ConnectorUnavailable({ status: 503 })
      }
      const reading = readingOf(deposit.value)
      if (Option.isNone(reading)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `deposit ${depositId} reported ${deposit.value.status}`
        })
      }
      switch (reading.value._tag) {
        case "completed":
          return {
            _tag: "authorized",
            reference: connectorReference(depositId),
            amount: Option.getOrElse(reading.value.amount, () => request.amount),
            rawStatus: reading.value.rawStatus,
            captured: true
          }
        case "pending":
          return {
            _tag: "requires_action",
            reference: connectorReference(depositId),
            amount: request.amount,
            nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
            rawStatus: reading.value.rawStatus
          }
        case "failed": {
          if (reading.value.failure._tag === "pending") {
            return {
              _tag: "requires_action",
              reference: connectorReference(depositId),
              amount: request.amount,
              nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
              rawStatus: reading.value.rawCode
            }
          }
          return yield* errorOf(reading.value.failure, reading.value.rawCode, reading.value.rawMessage)
        }
      }
    })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (request.paymentMethod._tag !== "mobile_money") {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod" })
      }
      const method = request.paymentMethod
      const country = countryFor(request.country, request.amount.currency)
      if (Option.isNone(country)) {
        return yield* new ConnectorInvalidRequest({ field: "country" })
      }
      const provider = providerCodeOf(method.provider, country.value)
      if (Option.isNone(provider)) {
        return yield* new ConnectorInvalidRequest({ field: "paymentMethod.provider" })
      }
      const depositId = yield* uuidFromKey(`pawapay-deposit:${request.idempotencyKey}`)
      const message = customerMessageOf(request.description)
      const base = {
        depositId,
        amount: majorAmountOf(request.amount),
        currency: request.amount.currency,
        payer: {
          type: "MMO",
          accountDetails: {
            phoneNumber: digitsOf(method.phoneNumber),
            provider: provider.value
          }
        }
      }
      const body: JsonObject = message === undefined ? base : { ...base, customerMessage: message }
      const sent = yield* sendJson(config, { method: "POST", path: "/v2/deposits", body })
      if (sent.status === 500) {
        return yield* authorizeFromDeposit(depositId, request)
      }
      const reply = yield* decodeReply(sent, PawapayDepositAnswer)
      switch (reply.body.status) {
        case "ACCEPTED":
          return {
            _tag: "requires_action",
            reference: connectorReference(depositId),
            amount: request.amount,
            nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
            rawStatus: reply.body.status
          }
        case "DUPLICATE_IGNORED":
          return yield* authorizeFromDeposit(depositId, request)
        case "REJECTED": {
          const rawCode = reply.body.failureReason?.failureCode ?? "UNKNOWN_ERROR"
          const rawMessage = reply.body.failureReason?.failureMessage ?? rawCode
          const failure = failureOf(rawCode)
          if (failure._tag === "pending") {
            return {
              _tag: "requires_action",
              reference: connectorReference(depositId),
              amount: request.amount,
              nextAction: { _tag: "await_mobile_confirmation", message: mobileConfirmationMessage },
              rawStatus: rawCode
            }
          }
          return yield* errorOf(failure, rawCode, rawMessage)
        }
        default:
          return yield* unexpectedFrom(reply)
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const deposit = yield* readDeposit(request.reference)
      if (Option.isNone(deposit)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const reading = readingOf(deposit.value)
      if (Option.isNone(reading)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `deposit ${request.reference} reported ${deposit.value.status}`
        })
      }
      const status = syncStatusOf(reading.value)
      if (Option.isNone(status)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `deposit ${request.reference} reported ${reading.value._tag}`
        })
      }
      return { reference: request.reference, status: status.value }
    })

  const readRefundForResult = (
    request: RefundRequest,
    refundId: string
  ): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const refund = yield* readRefund(refundId)
      if (Option.isNone(refund)) {
        return yield* new ConnectorUnavailable({ status: 503 })
      }
      return yield* refundedFrom(request, refundId, refund.value)
    })

  const refund = (request: RefundRequest): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const refundId = yield* uuidFromKey(`pawapay-refund:${request.idempotencyKey}`)
      const body: JsonObject = {
        refundId,
        depositId: request.reference,
        amount: majorAmountOf(request.amount),
        currency: request.amount.currency
      }
      const sent = yield* sendJson(config, { method: "POST", path: "/v2/refunds", body })
      if (sent.status === 500) {
        return yield* readRefundForResult(request, refundId)
      }
      const reply = yield* decodeReply(sent, PawapayRefundAnswer)
      switch (reply.body.status) {
        case "ACCEPTED":
          return {
            _tag: "refunded",
            reference: request.reference,
            refundReference: connectorReference(refundId),
            amount: request.amount,
            rawStatus: reply.body.status
          }
        case "DUPLICATE_IGNORED":
          return yield* readRefundForResult(request, refundId)
        case "REJECTED": {
          const rawCode = reply.body.failureReason?.failureCode ?? "UNKNOWN_ERROR"
          const rawMessage = reply.body.failureReason?.failureMessage ?? rawCode
          const failure = refundFailureOf(rawCode)
          if (failure._tag === "pending") {
            return {
              _tag: "refunded",
              reference: request.reference,
              refundReference: connectorReference(refundId),
              amount: request.amount,
              rawStatus: rawCode
            }
          }
          return yield* errorOf(failure, rawCode, rawMessage)
        }
        default:
          return yield* unexpectedFrom(reply)
      }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const refund = yield* readRefund(request.refundReference)
      if (Option.isNone(refund)) {
        return yield* new ConnectorInvalidRequest({ field: "refundReference" })
      }
      const value = refund.value
      switch (value.status) {
        case "COMPLETED": {
          const amount = value.amount === null || value.amount === undefined || value.currency === null ||
              value.currency === undefined
            ? Option.none()
            : moneyFrom(value.amount, value.currency)
          if (Option.isNone(amount)) {
            return yield* new ConnectorUnexpectedResponse({
              status: 200,
              bodySnippet: `refund ${request.refundReference} reported ${value.status}`
            })
          }
          return { _tag: "succeeded", amount: amount.value, rawStatus: value.status }
        }
        case "ACCEPTED":
        case "PROCESSING":
        case "IN_RECONCILIATION":
          return { _tag: "pending", rawStatus: value.status }
        case "FAILED": {
          const rawCode = value.failureReason?.failureCode ?? "UNKNOWN_ERROR"
          const rawMessage = value.failureReason?.failureMessage ?? rawCode
          const failure = refundFailureOf(rawCode)
          return failure._tag === "pending"
            ? { _tag: "pending", rawStatus: rawCode }
            : { _tag: "failed", error: errorOf(failure, rawCode, rawMessage), rawStatus: rawCode }
        }
        default:
          return yield* new ConnectorUnexpectedResponse({
            status: 200,
            bodySnippet: `refund ${request.refundReference} reported ${value.status}`
          })
      }
    })

  const readPayout = (
    payoutId: string
  ): Effect.Effect<Option.Option<PawapayPayout>, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const reply = yield* callPawapay(
        config,
        { method: "GET", path: `/v2/payouts/${encodeURIComponent(payoutId)}` },
        PawapayPayoutRead
      )
      if (reply.body.status === "NOT_FOUND") {
        return Option.none()
      }
      if (reply.body.data === undefined) {
        return yield* unexpectedFrom(reply)
      }
      return Option.some(reply.body.data)
    })

  const payout = (request: PayoutRequest): Effect.Effect<PayoutResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const payoutId = yield* payoutIdOf(request)
      const recipient = yield* payoutRecipient(request)
      const body: JsonObject = {
        payoutId,
        amount: majorAmountOf(request.amount),
        currency: request.amount.currency,
        recipient: {
          type: "MMO",
          accountDetails: { phoneNumber: recipient.phoneNumber, provider: recipient.provider }
        }
      }
      const sent = yield* sendJson(config, { method: "POST", path: "/v2/payouts", body })
      if (sent.status === 500) {
        const payoutRead = yield* readPayout(payoutId)
        if (Option.isNone(payoutRead)) {
          return yield* new ConnectorUnavailable({ status: sent.status })
        }
        const reading = payoutReadingOf(payoutRead.value, request.amount)
        if (Option.isNone(reading)) {
          return yield* unexpectedFrom({ body: payoutRead.value, status: sent.status, snippet: sent.text.slice(0, 200) })
        }
        return payoutResultOf(reading.value, payoutId, request.amount)
      }
      const reply = yield* decodeReply(sent, PawapayPayoutAnswer)
      switch (reply.body.status) {
        case "ACCEPTED":
          return {
            _tag: "accepted",
            reference: connectorReference(payoutId),
            amount: request.amount,
            rawStatus: reply.body.status
          }
        case "DUPLICATE_IGNORED": {
          const payoutRead = yield* readPayout(payoutId)
          if (Option.isNone(payoutRead)) {
            return yield* new ConnectorUnavailable({ status: 503 })
          }
          const reading = payoutReadingOf(payoutRead.value, request.amount)
          if (Option.isNone(reading)) {
            return yield* unexpectedFrom(reply)
          }
          return payoutResultOf(reading.value, payoutId, request.amount)
        }
        case "REJECTED": {
          const rawCode = reply.body.failureReason?.failureCode ?? "UNKNOWN_ERROR"
          return {
            _tag: "rejected",
            code: payoutFailureOf(rawCode),
            rawCode,
            rawMessage: reply.body.failureReason?.failureMessage ?? rawCode
          }
        }
        default:
          return yield* unexpectedFrom(reply)
      }
    })

  const syncPayout = (
    request: PayoutSyncRequest
  ): Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const payoutId = request.reference === undefined
        ? yield* payoutIdOf(request)
        : request.reference
      const payoutRead = yield* readPayout(payoutId)
      if (Option.isNone(payoutRead)) {
        return {
          _tag: "accepted",
          reference: connectorReference(payoutId),
          amount: request.amount,
          rawStatus: "NOT_FOUND"
        }
      }
      const reading = payoutReadingOf(payoutRead.value, request.amount)
      if (Option.isNone(reading)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 200,
          bodySnippet: `payout ${payoutId} reported ${payoutRead.value.status}`
        })
      }
      return payoutSyncResultOf(reading.value, payoutId, request.amount)
    })

  const fetchPublicKeys = callPawapay(config, { method: "GET", path: "/v2/public-key/http" }, PawapayPublicKeys)

  const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifyPawapayWebhook(request, Effect.map(fetchPublicKeys, (reply) => reply.body))

  const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(PawapayWebhookBody))(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* rejectedBody(request.rawBody)
      }
      const depositId = decoded.value.depositId ?? decoded.value.data?.depositId
      if (depositId === undefined) {
        return yield* rejectedBody(request.rawBody)
      }
      const deposit = yield* readDeposit(depositId)
      if (Option.isNone(deposit)) {
        return yield* rejectedBody(request.rawBody)
      }
      const reading = readingOf(deposit.value)
      if (Option.isNone(reading)) {
        return yield* rejectedBody(request.rawBody)
      }
      const status = syncStatusOf(reading.value)
      if (Option.isNone(status)) {
        return yield* rejectedBody(request.rawBody)
      }
      const bodyStatus = decoded.value.status ?? deposit.value.status
      const created = Schema.decodeUnknownOption(Timestamp)(decoded.value.created ?? "")
      const now = yield* Clock.currentTimeMillis
      const occurredAt = Option.getOrElse(created, () =>
        Schema.decodeSync(Timestamp)(new Date(now).toISOString())
      )
      return {
        _tag: "payment",
        eventId: `${depositId}:${bodyStatus}`,
        occurredAt,
        rawType: `deposit.${bodyStatus}`,
        reference: connectorReference(depositId),
        status: status.value
      }
    })

  return {
    checkKeys: Option.some(Effect.asVoid(callPawapay(config, { method: "GET", path: "/v2/wallet-balances" }, Schema.Unknown))),
    capabilities,
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    payout,
    syncPayout,
    verifyWebhook,
    parseWebhook
  }
}

export const makePawapayLayer = (config: PawapayConfig): Layer.Layer<Connector> =>
  Layer.succeed(Connector, makePawapayConnector(config))

const pawapayCredentialFields = [
  {
    name: "apiToken",
    key: "api-key",
    label: "API token",
    placeholder: "Paste the pawaPay API token",
    secret: true,
    optional: false
  }
] as const satisfies ReadonlyArray<ConnectorCredentialField>

export const pawapayDefinition = {
  kind: "pawapay",
  label: "pawaPay",
  logo: "pawapay",
  credentials: credentialSchemaOf(pawapayCredentialFields),
  credentialFields: pawapayCredentialFields,
  sandboxBaseUrl: pawapaySandboxBaseUrl,
  capabilities,
  payoutWallets: pawapayProviderRows,
  make: (credentials) =>
    Effect.map(decodeConfig(PawapayConfig, credentials), (config) => makePawapayConnector(config))
} satisfies ConnectorDefinition

export { PawapayConfig, pawapayDefaults, pawapayLiveBaseUrl, pawapaySandboxBaseUrl } from "./config.ts"
export { declineCodeOf, failureOf, pawapayFailureRows, payoutFailureOf, refundFailureOf } from "./codes.ts"
export type { PawapayFailure, PawapayFailureRow, PawapayPayoutFailureRow } from "./codes.ts"
export { majorAmountOf, digitsOf, moneyFrom } from "./money.ts"
export { pawapayProviderRows, providerCodeOf } from "./providers.ts"
export { uuidFromKey } from "./uuid.ts"
