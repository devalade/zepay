import { Clock, DateTime, Duration, Effect, HashMap, Layer, Option, Random, Ref, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse,
  currencyCodes,
  makeMoney
} from "@zepay/domain"
import type { ConnectorError, Money, NextAction } from "@zepay/domain"
import { Connector } from "../Connector.ts"
import type { ConnectorShape } from "../Connector.ts"
import { connectorReference, countryCode, WebhookEvent } from "../protocol.ts"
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
  WebhookRequest
} from "../protocol.ts"
import type { SimulatorConfig } from "./config.ts"
import { outcomeOf } from "./outcomes.ts"
import { challengeCompleted, refundStatusOf, statusOf } from "./state.ts"
import type { PendingAction, SimulatedPayment, SimulatedRefund } from "./state.ts"
import { verifySimulatorWebhook } from "./webhook.ts"

const simulatorCountries = ["NG", "GH", "KE", "ZA", "BJ", "SN", "CI", "FR", "GB", "US"].map(countryCode)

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
  sync: true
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

const unreachable = (value: never): never => value

const emptyPayment = (amount: Money): SimulatedPayment => ({
  authorized: amount,
  captured: zeroMoney(amount),
  refunded: zeroMoney(amount),
  pendingAction: Option.none(),
  canceled: false
})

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
export const makeSimulatorConnector = Effect.fn("makeSimulatorConnector")(function*(
  config: SimulatorConfig
): Effect.fn.Return<ConnectorShape> {
  const payments = yield* Ref.make(HashMap.empty<ConnectorReference, SimulatedPayment>())
  const refunds = yield* Ref.make(HashMap.empty<string, SimulatedRefund>())

  const find = (reference: ConnectorReference): Effect.Effect<Option.Option<SimulatedPayment>> =>
    Effect.map(Ref.get(payments), (current) => HashMap.get(current, reference))

  const save = (reference: ConnectorReference, payment: SimulatedPayment): Effect.Effect<void> =>
    Ref.update(payments, HashMap.set(reference, payment))

  const findRefund = (refundReference: string): Effect.Effect<Option.Option<SimulatedRefund>> =>
    Effect.map(Ref.get(refunds), (current) => HashMap.get(current, refundReference))

  const saveRefund = (refundReference: string, refund: SimulatedRefund): Effect.Effect<void> =>
    Ref.update(refunds, HashMap.set(refundReference, refund))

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
      const reference = connectorReference(`sim_${request.paymentId}`)
      const previous = yield* find(reference)
      const outcome = outcomeOf(request.amount, request.paymentMethod)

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
            yield* save(reference, emptyPayment(request.amount))
            return { _tag: "authorized", reference, amount: request.amount, rawStatus: "authorized" }
          }
          const action: PendingAction = {
            nextAction: nextActionFor(request),
            idempotencyKey: request.idempotencyKey
          }
          yield* save(reference, { ...emptyPayment(request.amount), pendingAction: Option.some(action) })
          return {
            _tag: "requires_action",
            reference,
            amount: request.amount,
            nextAction: action.nextAction,
            rawStatus: "requires_action"
          }
        }
        case "success":
          yield* save(reference, emptyPayment(request.amount))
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
          settleAtMillis: config.chaos.failureRate > 0 ? now + refundSettlementMs : now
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
})

export const makeSimulatorLayer = (config: SimulatorConfig): Layer.Layer<Connector> =>
  Layer.effect(Connector, makeSimulatorConnector(config))

export { SimulatorConfig, simulatorDefaults } from "./config.ts"
export type { ChaosConfig, LatencyConfig, OutageWindow } from "./config.ts"
export { simulatorWebhookHeader, signSimulatorWebhook, simulatorWebhookRequest } from "./webhook.ts"
