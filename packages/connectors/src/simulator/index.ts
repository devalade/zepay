import { Clock, DateTime, Duration, Effect, HashMap, Layer, Option, Random, Ref, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse,
  Timestamp,
  currencyCodes,
  makeMoney
} from "@zepay/domain"
import type { ConnectorError, Money, NextAction } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { credentialSchemaOf } from "../definition.ts"
import type { ConnectorDefinition, Wallet } from "../definition.ts"
import { connectorReference, countryCode } from "../primitives.ts"
import { WebhookEvent } from "../protocol.ts"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureRequest,
  CaptureResult,
  ConnectorCapabilities,
  ConnectorReference,
  ListTransactionsRequest,
  PayoutRequest,
  PayoutResult,
  PayoutSyncRequest,
  PayoutSyncResult,
  ProviderTransaction,
  ProviderTransactionStatus,
  RefundRequest,
  RefundResult,
  RefundSyncStatus,
  SyncRefundRequest,
  SyncRequest,
  SyncResult,
  VoidRequest,
  VoidResult,
  WebhookRequest
} from "../protocol.ts"
import type { SimulatorConfig } from "./config.ts"
import { simulatorConfigOf } from "./config.ts"
import { outcomeOf, payoutOutcomeOf } from "./outcomes.ts"
import { challengeCompleted, payoutStatusOf, refundStatusOf, statusOf } from "./state.ts"
import type { PendingAction, SimulatedPayment, SimulatedPayout, SimulatedRefund } from "./state.ts"
import { verifySimulatorWebhook } from "./webhook.ts"

const simulatorCountries = ["NG", "GH", "KE", "ZA", "BJ", "SN", "CI", "FR", "GB", "US"].map(countryCode)

const simulatorWallets: ReadonlyArray<Wallet> = [
  { country: "BJ", network: "mtn" },
  { country: "BJ", network: "moov" },
  { country: "BJ", network: "celtiis" },
  { country: "CI", network: "orange" },
  { country: "CI", network: "mtn" },
  { country: "CI", network: "moov" },
  { country: "CI", network: "wave" },
  { country: "SN", network: "orange" },
  { country: "SN", network: "wave" },
  { country: "SN", network: "free" },
  { country: "GH", network: "mtn" },
  { country: "GH", network: "airtel" },
  { country: "KE", network: "mpesa" },
  { country: "KE", network: "airtel" },
  { country: "NG", network: "mtn" }
]

const capabilities: ConnectorCapabilities = {
  connector: "simulator",
  methods: ["card", "mobile_money", "bank_transfer", "wallet_redirect"],
  currencies: [...currencyCodes],
  countries: simulatorCountries,
  captureModes: ["automatic", "manual"],
  webhook: "hmac_sha256",
  partialCapture: true,
  partialRefund: true,
  multipleCapture: true,
  voidAuthorization: true,
  sync: true,
  networkTokens: true,
  payouts: {
    currencies: [...currencyCodes],
    countries: simulatorCountries
  }
}

const latencyOf = (config: SimulatorConfig): Effect.Effect<Duration.Duration> =>
  Effect.gen(function*() {
    const min = Math.min(config.latency.minMs, config.latency.maxMs)
    const max = Math.max(config.latency.minMs, config.latency.maxMs)
    const draw = yield* Random.next
    return Duration.millis(min + Math.floor(draw * (max - min + 1)))
  })

const sleepFor = (duration: Duration.Duration): Effect.Effect<void> =>
  Duration.toMillis(duration) > 0 ? Effect.sleep(duration) : Effect.void

/**
 * Reads `Clock` so a test pins "now" inside an outage window instead of waiting
 * for one. Draws a `Random` value only when `failureRate` is above zero, so a
 * fixed seed gives a fixed outcome sequence.
 */
const chaosOf = (config: SimulatorConfig): Effect.Effect<ConnectorUnavailable | null> =>
  Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    const insideWindow = config.chaos.outageWindows.some((window) => {
      const start = DateTime.toEpochMillis(window.start)
      const end = DateTime.toEpochMillis(window.end)
      return now >= start && now <= end
    })
    if (insideWindow) {
      return new ConnectorUnavailable({ status: 503 })
    }
    if (config.chaos.failureRate <= 0) {
      return null
    }
    const draw = yield* Random.next
    return draw < config.chaos.failureRate ? new ConnectorUnavailable({ status: 503 }) : null
  })

const zeroMoney = (amount: Money): Money => makeMoney(0n, amount.currency)

/**
 * How long a refund stays `pending` when the connector runs with a chaos
 * failure rate. A flaky PSP accepts the refund but confirms it later, which is
 * the state `RefundResult` cannot express.
 */
const refundSettlementMs = 60_000

/** How long an accepted simulated payout stays processing before it settles. */
const payoutSettlementMs = 60_000

const unreachable = (value: never): never => value

const emptyPayment = (amount: Money, createdAtMillis: number): SimulatedPayment => ({
  authorized: amount,
  captured: zeroMoney(amount),
  refunded: zeroMoney(amount),
  pendingAction: Option.none(),
  canceled: false,
  createdAtMillis
})

const historyStatus = (payment: SimulatedPayment): ProviderTransactionStatus => {
  switch (statusOf(payment)._tag) {
    case "captured":
    case "partially_captured":
      return "succeeded"
    case "canceled":
      return "canceled"
    case "declined":
      return "failed"
    case "authorized":
    case "pending":
    case "requires_action":
      return "pending"
  }
}

const momentOf = (millis: number): Timestamp =>
  Schema.decodeSync(Timestamp)(new Date(millis).toISOString())

const nextActionFor = (request: AuthorizeRequest): NextAction => {
  const url = `https://simulator.zepay.test/3ds/${request.paymentId}`
  return request.returnUrl === undefined
    ? { _tag: "redirect_to_url", url }
    : { _tag: "redirect_to_url", url, returnUrl: request.returnUrl }
}

/**
 * Deterministic PSP stand-in. State lives in the layer, so every test gets its
 * own world. An outage check runs before any state change, and a retried 3DS
 * authorize with the same idempotency key replays `requires_action` instead of
 * completing the action.
 */
const payoutResultOf = (current: SimulatedPayout, nowMillis: number): PayoutResult => {
  const status = payoutStatusOf(current, nowMillis)
  switch (status._tag) {
    case "accepted":
      return {
        _tag: "accepted",
        reference: current.reference,
        amount: current.amount,
        rawStatus: "accepted"
      }
    case "succeeded":
      return {
        _tag: "succeeded",
        reference: current.reference,
        amount: current.amount,
        rawStatus: "succeeded"
      }
    case "failed":
      return {
        _tag: "failed",
        code: Option.getOrElse(current.code, () => "unknown"),
        rawCode: Option.getOrElse(current.code, () => "unknown"),
        rawMessage: "Simulated payout failure"
      }
  }
}

export const makeSimulatorConnector = Effect.fn("makeSimulatorConnector")(function*(
  config: SimulatorConfig
): Effect.fn.Return<ConnectorShape> {
  const payments = yield* Ref.make(HashMap.empty<ConnectorReference, SimulatedPayment>())
  const refunds = yield* Ref.make(HashMap.empty<string, SimulatedRefund>())
  const payouts = yield* Ref.make(HashMap.empty<ConnectorReference, SimulatedPayout>())
  // A configured decline counts calls per reference, so `declineTimes: 1`
  // refuses the first authorize and approves the retry.
  const calls = yield* Ref.make(HashMap.empty<ConnectorReference, number>())

  const find = (reference: ConnectorReference): Effect.Effect<Option.Option<SimulatedPayment>> =>
    Effect.map(Ref.get(payments), (current) => HashMap.get(current, reference))

  const save = (reference: ConnectorReference, payment: SimulatedPayment): Effect.Effect<void> =>
    Ref.update(payments, HashMap.set(reference, payment))

  const findRefund = (refundReference: string): Effect.Effect<Option.Option<SimulatedRefund>> =>
    Effect.map(Ref.get(refunds), (current) => HashMap.get(current, refundReference))

  const saveRefund = (refundReference: string, refund: SimulatedRefund): Effect.Effect<void> =>
    Ref.update(refunds, HashMap.set(refundReference, refund))

  const findPayout = (reference: ConnectorReference): Effect.Effect<Option.Option<SimulatedPayout>> =>
    Effect.map(Ref.get(payouts), (current) => HashMap.get(current, reference))

  const savePayout = (reference: ConnectorReference, payout: SimulatedPayout): Effect.Effect<void> =>
    Ref.update(payouts, HashMap.set(reference, payout))

  const beforeCall = Effect.gen(function*() {
    yield* sleepFor(yield* latencyOf(config))
    return yield* chaosOf(config)
  })

  const authorize = (
    request: AuthorizeRequest
  ): Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      if (request.networkToken !== undefined && config.networkTokens === false) {
        return yield* new ConnectorInvalidRequest({ field: "networkToken" })
      }
      const reference = connectorReference(`sim_${request.paymentId}`)
      const previous = yield* find(reference)
      const callNumber = yield* Effect.flatMap(Ref.get(calls), (current) => {
        const next = Option.getOrElse(HashMap.get(current, reference), () => 0) + 1
        return Effect.as(Ref.update(calls, HashMap.set(reference, next)), next)
      })
      const forcedDecline =
        config.declineCode !== undefined &&
        callNumber <= (config.declineTimes ?? Number.MAX_SAFE_INTEGER)
      if (forcedDecline && config.declineCode !== undefined) {
        return yield* new ConnectorDeclined({
          declineCode: config.declineCode,
          rawCode: config.declineCode,
          rawMessage: `Simulated decline: ${config.declineCode}`
        })
      }
      const outcome = outcomeOf(request.amount, request.paymentMethod, request.networkToken)
      const openedAtMillis = Option.isSome(previous)
        ? previous.value.createdAtMillis
        : yield* Clock.currentTimeMillis

      switch (outcome._tag) {
        case "decline":
          return yield* new ConnectorDeclined({
            declineCode: outcome.declineCode,
            rawCode: outcome.rawCode,
            rawMessage: outcome.rawMessage
          })
        case "unavailable":
          return yield* new ConnectorUnavailable({ status: 503 })
        case "timeout":
          return yield* new ConnectorTimeout()
        case "requires_action": {
          const pending = Option.isSome(previous) ? previous.value.pendingAction : Option.none<PendingAction>()
          if (Option.isSome(pending)) {
            if (pending.value.idempotencyKey === request.idempotencyKey) {
              return {
                _tag: "requires_action",
                reference,
                amount: request.amount,
                nextAction: pending.value.nextAction,
                rawStatus: "requires_action"
              }
            }
            yield* save(reference, emptyPayment(request.amount, openedAtMillis))
            return { _tag: "authorized", reference, amount: request.amount, rawStatus: "authorized" }
          }
          const action: PendingAction = {
            nextAction: nextActionFor(request),
            idempotencyKey: request.idempotencyKey
          }
          yield* save(reference, { ...emptyPayment(request.amount, openedAtMillis), pendingAction: Option.some(action) })
          return {
            _tag: "requires_action",
            reference,
            amount: request.amount,
            nextAction: action.nextAction,
            rawStatus: "requires_action"
          }
        }
        case "success":
          yield* save(reference, emptyPayment(request.amount, openedAtMillis))
          return { _tag: "authorized", reference, amount: request.amount, rawStatus: "authorized" }
        default:
          return unreachable(outcome)
      }
    })

  const capture = (
    request: CaptureRequest
  ): Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const current = yield* find(request.reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const payment = current.value
      if (payment.canceled) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      if (request.amount.currency !== payment.authorized.currency) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const remaining = payment.authorized.amount - payment.captured.amount
      if (request.amount.amount <= 0n || request.amount.amount > remaining) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      // Recorded with the capture, after every refusal, so a refused capture
      // leaves the challenge open.
      const completed = challengeCompleted(payment)
      yield* save(request.reference, {
        ...completed,
        captured: makeMoney(completed.captured.amount + request.amount.amount, completed.authorized.currency)
      })
      return { _tag: "captured", reference: request.reference, amount: request.amount, rawStatus: "captured" }
    })

  const voidAuthorization = (
    request: VoidRequest
  ): Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const current = yield* find(request.reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const payment = current.value
      if (payment.captured.amount > 0n) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      yield* save(request.reference, { ...payment, canceled: true, pendingAction: Option.none() })
      return { _tag: "voided", reference: request.reference, rawStatus: "canceled" }
    })

  const refund = (
    request: RefundRequest
  ): Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const current = yield* find(request.reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const payment = current.value
      if (request.amount.currency !== payment.captured.currency) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      const remaining = payment.captured.amount - payment.refunded.amount
      if (request.amount.amount <= 0n || request.amount.amount > remaining) {
        return yield* new ConnectorInvalidRequest({ field: "amount" })
      }
      yield* save(request.reference, {
        ...payment,
        refunded: makeMoney(payment.refunded.amount + request.amount.amount, payment.captured.currency)
      })
      const refundReference = connectorReference(`sim_${request.refundId}`)
      const recorded = yield* findRefund(refundReference)
      if (Option.isNone(recorded)) {
        const now = yield* Clock.currentTimeMillis
        yield* saveRefund(refundReference, {
          paymentReference: request.reference,
          amount: request.amount,
          settleAtMillis: config.chaos.failureRate > 0 ? now + refundSettlementMs : now,
          createdAtMillis: now
        })
      }
      return {
        _tag: "refunded",
        reference: request.reference,
        refundReference,
        amount: request.amount,
        rawStatus: "succeeded"
      }
    })

  const sync = (request: SyncRequest): Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const current = yield* find(request.reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const completed = challengeCompleted(current.value)
      if (completed !== current.value) {
        yield* save(request.reference, completed)
      }
      return { reference: request.reference, status: statusOf(completed) }
    })

  const syncRefund = (
    request: SyncRefundRequest
  ): Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const current = yield* findRefund(request.refundReference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "refundReference" })
      }
      if (current.value.paymentReference !== request.reference) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      return refundStatusOf(current.value, yield* Clock.currentTimeMillis)
    })

  const payout = (
    request: PayoutRequest
  ): Effect.Effect<PayoutResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const reference = connectorReference(`sim_po_${request.payoutId}`)
      const previous = yield* findPayout(reference)
      const now = yield* Clock.currentTimeMillis
      if (Option.isSome(previous)) {
        return payoutResultOf(previous.value, now)
      }
      const outcome = config.payoutRejection === undefined
        ? payoutOutcomeOf(request.amount)
        : { _tag: "reject" as const, code: config.payoutRejection }
      switch (outcome._tag) {
        case "reject":
          return {
            _tag: "rejected",
            code: outcome.code,
            rawCode: outcome.code,
            rawMessage: `Simulated payout rejection: ${outcome.code}`
          }
        case "success":
          yield* savePayout(reference, {
            reference,
            amount: request.amount,
            code: Option.none(),
            settleAtMillis: now,
            createdAtMillis: now
          })
          return {
            _tag: "succeeded",
            reference,
            amount: request.amount,
            rawStatus: "succeeded"
          }
        case "accepted":
        case "timeout": {
          yield* savePayout(reference, {
            reference,
            amount: request.amount,
            code: Option.none(),
            settleAtMillis: now + (config.payoutSettleMs ?? payoutSettlementMs),
            createdAtMillis: now
          })
          if (outcome._tag === "timeout") {
            return yield* new ConnectorTimeout()
          }
          return {
            _tag: "accepted",
            reference,
            amount: request.amount,
            rawStatus: "accepted"
          }
        }
        case "unavailable":
          return yield* new ConnectorUnavailable({ status: 503 })
        default:
          return unreachable(outcome)
      }
    })

  const syncPayout = (
    request: PayoutSyncRequest
  ): Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      const chaos = yield* beforeCall
      if (chaos !== null) {
        return yield* chaos
      }
      const reference = request.reference ?? connectorReference(`sim_po_${request.payoutId}`)
      const current = yield* findPayout(reference)
      if (Option.isNone(current)) {
        return yield* new ConnectorInvalidRequest({ field: "reference" })
      }
      const result = payoutResultOf(current.value, yield* Clock.currentTimeMillis)
      switch (result._tag) {
        case "accepted":
          return result
        case "succeeded":
          return result
        case "failed":
          return result
        case "rejected":
          return {
            _tag: "failed",
            code: result.code,
            rawCode: result.rawCode,
            rawMessage: result.rawMessage
          }
      }
    })

  const listTransactions = (
    request: ListTransactionsRequest
  ): Effect.Effect<ReadonlyArray<ProviderTransaction>, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function* () {
      yield* sleepFor(yield* latencyOf(config))
      const from = Date.parse(`${request.from}T00:00:00.000Z`)
      const to = Date.parse(`${request.to}T00:00:00.000Z`) + 24 * 60 * 60 * 1000
      const inRange = (millis: number): boolean => millis >= from && millis < to
      const now = yield* Clock.currentTimeMillis
      const payins = HashMap.toEntries(yield* Ref.get(payments)).flatMap(
        ([reference, payment]): ReadonlyArray<ProviderTransaction> => {
          if (!inRange(payment.createdAtMillis)) {
            return []
          }
          const amount = payment.captured.amount > 0n ? payment.captured : payment.authorized
          return [
            {
              reference,
              kind: "payin",
              status: historyStatus(payment),
              amountMinor: amount.amount,
              currency: amount.currency,
              occurredAt: momentOf(payment.createdAtMillis)
            }
          ]
        }
      )
      const refundRows = HashMap.toEntries(yield* Ref.get(refunds)).flatMap(
        ([reference, refund]): ReadonlyArray<ProviderTransaction> => {
          if (!inRange(refund.createdAtMillis)) {
            return []
          }
          const settled = refundStatusOf(refund, now)._tag === "succeeded"
          return [
            {
              reference,
              kind: "refund",
              status: settled ? "succeeded" : "pending",
              amountMinor: refund.amount.amount,
              currency: refund.amount.currency,
              occurredAt: momentOf(refund.createdAtMillis)
            }
          ]
        }
      )
      const payoutRows = HashMap.toEntries(yield* Ref.get(payouts)).flatMap(
        ([reference, payout]): ReadonlyArray<ProviderTransaction> => {
          if (!inRange(payout.createdAtMillis)) {
            return []
          }
          const settled = payoutStatusOf(payout, now)
          const status: ProviderTransactionStatus = settled._tag === "accepted"
            ? "pending"
            : settled._tag === "succeeded"
              ? "succeeded"
              : "failed"
          return [
            {
              reference,
              kind: "payout",
              status,
              amountMinor: payout.amount.amount,
              currency: payout.amount.currency,
              occurredAt: momentOf(payout.createdAtMillis)
            }
          ]
        }
      )
      return [...payins, ...refundRows, ...payoutRows]
    })

  const verifyWebhook = (
    request: WebhookRequest
  ): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
    verifySimulatorWebhook(config.webhookSecret, request) ? Effect.void : Effect.fail(new ConnectorAuthFailed())
  const parseWebhook = (
    request: WebhookRequest
  ): Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient> =>
    Effect.gen(function*() {
      if (!verifySimulatorWebhook(config.webhookSecret, request)) {
        return yield* new ConnectorAuthFailed()
      }
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(WebhookEvent))(request.rawBody)
      if (Option.isNone(decoded)) {
        return yield* new ConnectorUnexpectedResponse({
          status: 400,
          bodySnippet: request.rawBody.slice(0, 200)
        })
      }
      return decoded.value
    })

  const shape: ConnectorShape = {
    checkKeys: Option.some(Effect.void),
    capabilities: { ...capabilities, networkTokens: config.networkTokens ?? true },
    authorize,
    capture,
    void: voidAuthorization,
    refund,
    sync,
    syncRefund,
    payout,
    syncPayout,
    listTransactions,
    verifyWebhook,
    parseWebhook
  }
  return shape
})

export const makeSimulatorLayer = (config: SimulatorConfig): Layer.Layer<Connector> =>
  Layer.effect(Connector, makeSimulatorConnector(config))

export const simulatorDefinition = {
  kind: "simulator",
  label: "Simulator",
  logo: "simulator",
  credentials: credentialSchemaOf([]),
  credentialFields: [],
  capabilities,
  payoutWallets: simulatorWallets,
  make: (credentials) => makeSimulatorConnector(simulatorConfigOf(credentials))
} satisfies ConnectorDefinition

export { SimulatorConfig, simulatorDefaults } from "./config.ts"
export type { ChaosConfig, LatencyConfig, OutageWindow } from "./config.ts"
export { simulatorWebhookHeader, signSimulatorWebhook, simulatorWebhookRequest } from "./webhook.ts"
