import { Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import type { RefundRequest } from "@zepay/connectors"
import { DateTime } from "effect"
import {
  AmountExceedsCapturable,
  IdempotencyConflict,
  Money,
  PaymentNotFound,
  ValidationFailed,
  zero
} from "@zepay/domain"
import type { PaymentCommand } from "@zepay/core"
import type { Mutable } from "../optional.ts"
import type {
  DomainError,
  Money as MoneyType,
  PaymentId,
  PaymentIntent,
  Refund,
  Timestamp
} from "@zepay/domain"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  PaymentIntent as PaymentIntentSchema,
  PaymentId as PaymentIdSchema,
  PaymentMethod as PaymentMethodSchema,
  MerchantId as MerchantIdSchema,
  Refund as RefundSchema,
  RefundId as RefundIdSchema,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import { capturable, feeFor, fold, refundable, transition } from "@zepay/core"
import type { Payment } from "@zepay/core"
import { connectorReference } from "@zepay/connectors"
import { PaymentCancelRequest, PaymentCaptureRequest, PaymentCreateRequest } from "@zepay/api-spec"
import type { PaymentCreateRequest as PaymentCreateRequestType } from "@zepay/api-spec"
import { accountById, feeScheduleOf } from "../db/connector-accounts.ts"
import { toValidationFailed } from "../validation.ts"
import { authorize } from "./authorize.ts"
import { commit } from "./persist.ts"
import type { PaymentDeps } from "./deps.ts"
import { decodeError, encodeError } from './protocol.ts';
import type { DoCommand, DoResult } from './protocol.ts';
import type { AttemptReference } from "./store.ts"
import type { PaymentAttempt } from "@zepay/domain"

const encodeIntent = (intent: PaymentIntent): string => JSON.stringify(Schema.encodeSync(PaymentIntentSchema)(intent))

const encodeRefund = (refund: Refund): string => JSON.stringify(Schema.encodeSync(RefundSchema)(refund))

const respond = (status: number, body: string): DoResult => ({ ok: true, status, body })

// A failed command is a result too: the same key must answer with the same
// refusal instead of running the command again.
const failureStatusCode = -1

/**
 * A refund's PSP handle lives in the same reference table as an attempt's,
 * under a key that cannot collide with an attempt id. The payment's own
 * reference is kept by the attempt, so this row holds only the refund side.
 */
const refundReferenceKey = (refundId: string): string => `refund:${refundId}`

const fail = (error: DomainError): DoResult => ({ ok: false, error: encodeError(error) })

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  input: unknown
): Effect.Effect<S["Type"], ValidationFailed> =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(toValidationFailed))

const decodeJson = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  json: string
): Effect.Effect<S["Type"], ValidationFailed> =>
  Effect.flatMap(
    Effect.try({
      try: () => JSON.parse(json) as unknown,
      catch: () =>
        new ValidationFailed({ issues: [{ path: [], message: "request body is not valid JSON" }] })
    }),
    (parsed) => decode(schema, parsed)
  )

const stateOf = (deps: PaymentDeps): Option.Option<Payment> => fold(deps.store.events())

const requirePayment = (
  deps: PaymentDeps,
  paymentId: PaymentId
): Effect.Effect<Payment, PaymentNotFound> =>
  Effect.flatMap(
    Effect.sync(() => stateOf(deps)),
    Option.match({
      onNone: () => Effect.fail(new PaymentNotFound({ paymentId })),
      onSome: (payment) => Effect.succeed(payment)
    })
  )

const timestamp = (json: string): Effect.Effect<Timestamp, ValidationFailed> => decode(TimestampSchema, json)

/**
 * A payment may be charged without the shopper only when Zepay already holds
 * the card, or when it is a subscription renewal. Anything else has no consent
 * to retry, so recovery never applies to it.
 */
const offSessionOf = (request: PaymentCreateRequestType): ValidationFailed | undefined => {
  if (request.offSession !== true) {
    return undefined
  }
  const renewal = request.metadata?.subscription_renewal === "true"
  const savedCard = request.paymentMethod?._tag === "card"
  return renewal || savedCard
    ? undefined
    : new ValidationFailed({
        issues: [
          {
            path: ["off_session"],
            message: "an off-session payment needs a saved card token or a subscription renewal"
          }
        ]
      })
}

const mutate = (
  deps: PaymentDeps,
  stamp: { readonly idempotencyKey: string; readonly requestHash: string; readonly now: string },
  run: Effect.Effect<{ readonly status: number; readonly body: string }, DomainError, HttpClient.HttpClient>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const existing = deps.store.idempotency(stamp.idempotencyKey)
    if (existing !== undefined) {
      if (existing.requestHash !== stamp.requestHash) {
        return fail(new IdempotencyConflict({ key: stamp.idempotencyKey }))
      }
      return existing.status === failureStatusCode
        ? fail(decodeError(existing.body))
        : respond(existing.status, existing.body)
    }
    const outcome = yield* Effect.result(run)
    if (outcome._tag === "Failure") {
      deps.store.saveIdempotency(stamp.idempotencyKey, {
        requestHash: stamp.requestHash,
        status: failureStatusCode,
        body: encodeError(outcome.failure),
        createdAt: stamp.now
      })
      return fail(outcome.failure)
    }
    deps.store.saveIdempotency(stamp.idempotencyKey, {
      requestHash: stamp.requestHash,
      status: outcome.success.status,
      body: outcome.success.body,
      createdAt: stamp.now
    })
    return respond(outcome.success.status, outcome.success.body)
  })

const envelope = (deps: PaymentDeps, at: Timestamp, intentId: PaymentId) =>
  Effect.map(deps.ids.eventId(), (eventId) => ({ intentId, eventId, occurredAt: at }))

const apply = (
  deps: PaymentDeps,
  current: Payment,
  at: Timestamp,
  build: (base: { readonly intentId: PaymentId; readonly eventId: PaymentCommand["eventId"]; readonly occurredAt: Timestamp }) => PaymentCommand
): Effect.Effect<Payment, DomainError> =>
  Effect.gen(function* () {
    const base = yield* envelope(deps, at, current.intent.id)
    const [next, events] = yield* transition(Option.some(current), build(base))
    yield* commit(deps, Option.some(current), next, events)
    return next
  })

const connectorFor = (deps: PaymentDeps, payment: Payment, connectorAccountId: string) =>
  Effect.gen(function* () {
    const id = yield* decode(ConnectorAccountIdSchema, connectorAccountId)
    const row = yield* accountById(deps.db, payment.intent.merchantId, id)
    if (row === undefined) {
      return yield* Effect.die(new Error(`connector account ${connectorAccountId} is missing`))
    }
    return yield* deps.connectorFor(row)
  })

const referenceAttempt = (
  deps: PaymentDeps,
  payment: Payment
): Option.Option<{ readonly attempt: PaymentAttempt; readonly reference: AttemptReference }> => {
  const references = deps.store.references()
  const candidates = payment.intent.attempts.filter(
    (attempt) => attempt.result === "authorized" || attempt.result === "captured"
  )
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const attempt = candidates[index]
    if (attempt === undefined) {
      continue
    }
    const reference = references.find((entry) => entry.attemptId === attempt.id)
    if (reference !== undefined) {
      return Option.some({ attempt, reference })
    }
  }
  return Option.none()
}

const create = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "create" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const request = yield* decodeJson(PaymentCreateRequest, command.request)
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const merchantId = yield* decode(MerchantIdSchema, command.merchantId)
    const at = yield* timestamp(command.now)
    const offSessionIssue = offSessionOf(request)
    if (offSessionIssue !== undefined) {
      return yield* offSessionIssue
    }
    if (request.offSession === true && request.paymentMethod?._tag === "card") {
      yield* deps.provisionNetworkToken(merchantId, request.paymentMethod.token)
    }
    const base = yield* envelope(deps, at, paymentId)
    const createCommand: Mutable<Extract<PaymentCommand, { readonly _tag: "create_payment" }>> = {
      _tag: "create_payment",
      ...base,
      merchantId,
      amount: request.amount,
      captureMode: request.captureMode ?? "automatic",
      metadata: request.metadata ?? {}
    }
    if (request.paymentMethod !== undefined) {
      createCommand.paymentMethod = request.paymentMethod
    }
    if (request.offSession === true) {
      createCommand.offSession = true
    }
    if (request.description !== undefined) {
      createCommand.description = request.description
    }
    const created = yield* transition(Option.none(), createCommand)
    const [payment, events] = created
    yield* commit(deps, Option.none(), payment, events)
    if (request.confirm !== true) {
      return { status: 201, body: encodeIntent(payment.intent) }
    }
    const confirmed = yield* apply(deps, payment, at, (envelopeBase) => ({
      _tag: "confirm_payment",
      ...envelopeBase
    }))
    const authorized = yield* authorize(
      deps,
      confirmed,
      at,
      command.idempotencyKey,
      command.keyMode ?? "test"
    )
    return { status: 201, body: encodeIntent(authorized.intent) }
  }))

const confirm = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "confirm" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const at = yield* timestamp(command.now)
    const payment = yield* requirePayment(deps, paymentId)
    const confirmed = yield* apply(deps, payment, at, (base) => ({ _tag: "confirm_payment", ...base }))
    if (command.keyMode !== undefined) {
      deps.store.rememberKeyMode(command.keyMode)
    }
    const authorized = yield* authorize(
      deps,
      confirmed,
      at,
      command.idempotencyKey,
      command.keyMode ?? "test",
      {
        ...(command.returnUrl === undefined ? undefined : { returnUrl: command.returnUrl }),
        ...(command.shopper === undefined ? undefined : { shopper: command.shopper })
      }
    )
    return { status: 200, body: encodeIntent(authorized.intent) }
  }))

/**
 * The hosted checkout hands the customer's method to the payment it was opened
 * for. Attaching and confirming stay two commands: a payment can be created
 * without a method, and the state machine only accepts a method while it is
 * waiting for one.
 */
const attach = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "attach" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const method = yield* decodeJson(PaymentMethodSchema, command.paymentMethod)
    const at = yield* timestamp(command.now)
    const payment = yield* requirePayment(deps, paymentId)
    const next = yield* apply(deps, payment, at, (base) => ({
      _tag: "attach_payment_method",
      ...base,
      paymentMethod: method
    }))
    return { status: 200, body: encodeIntent(next.intent) }
  }))

const capture = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "capture" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const at = yield* timestamp(command.now)
    const request = command.amount === undefined ? {} : yield* decodeJson(PaymentCaptureRequest, command.amount)
    const payment = yield* requirePayment(deps, paymentId)
    const available = Option.getOrElse(capturable(payment), () => zero(payment.intent.amount.currency))
    const amount = request.amount ?? available
    // A capture the domain would reject must not reach the PSP: the amount is
    // checked against the authorized hold first.
    if (amount.amount <= 0n || amount.currency !== payment.intent.amount.currency) {
      return yield* Effect.fail(
        new ValidationFailed({ issues: [{ path: ["amount"], message: "amount must be positive and match the payment currency" }] })
      )
    }
    if (amount.amount > available.amount) {
      return yield* Effect.fail(new AmountExceedsCapturable({ requested: amount, capturable: available }))
    }
    const captured = referenceAttempt(deps, payment)
    if (Option.isNone(captured)) {
      return yield* Effect.die(new Error("a capture needs an authorized attempt reference"))
    }
    const connector = yield* connectorFor(deps, payment, captured.value.attempt.connectorAccountId)
    yield* connector.capture({
      paymentId,
      reference: connectorReference(captured.value.reference.reference),
      amount,
      idempotencyKey: command.idempotencyKey
    })
    const next = yield* apply(deps, payment, at, (base) => ({ _tag: "capture_payment", ...base, amount }))
    return { status: 200, body: encodeIntent(next.intent) }
  }))

const cancel = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "cancel" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const at = yield* timestamp(command.now)
    const request = command.reason === undefined ? {} : yield* decodeJson(PaymentCancelRequest, command.reason)
    const payment = yield* requirePayment(deps, paymentId)
    const held = payment.intent.state === "requires_capture" || payment.intent.state === "partially_captured"
    if (held) {
      const reference = referenceAttempt(deps, payment)
      if (Option.isSome(reference)) {
        const connector = yield* connectorFor(deps, payment, reference.value.attempt.connectorAccountId)
        yield* connector.void({
          paymentId,
          reference: connectorReference(reference.value.reference.reference),
          idempotencyKey: command.idempotencyKey
        })
      }
    }
    const reason = request.reason
    const next = yield* apply(deps, payment, at, (base) =>
      reason === undefined ? { _tag: "cancel_payment", ...base } : { _tag: "cancel_payment", ...base, reason }
    )
    return { status: 200, body: encodeIntent(next.intent) }
  }))

const refund = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "refund" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const refundId = yield* decode(RefundIdSchema, command.refundId)
    const at = yield* timestamp(command.now)
    const requested: MoneyType | undefined =
      command.amount === undefined ? undefined : (yield* decodeJson(Money, command.amount))
    const payment = yield* requirePayment(deps, paymentId)
    const available = Option.getOrElse(refundable(payment), () => zero(payment.intent.amount.currency))
    const amount = requested ?? available
    const requestedRefund = yield* apply(deps, payment, at, (base) => {
      const requestCommand: Mutable<Extract<PaymentCommand, { readonly _tag: "request_refund" }>> = {
        _tag: "request_refund",
        ...base,
        refundId,
        amount
      }
      if (command.reason !== undefined) {
        requestCommand.reason = command.reason
      }
      return requestCommand
    })
    const pending = requestedRefund.refunds.find((entry) => entry.id === refundId)
    if (pending === undefined) {
      return yield* Effect.die(new Error("request_refund did not record the refund"))
    }
    const reference = referenceAttempt(deps, requestedRefund)
    if (Option.isNone(reference)) {
      return yield* Effect.die(new Error("a refund needs a captured attempt reference"))
    }
    const connector = yield* connectorFor(deps, requestedRefund, reference.value.attempt.connectorAccountId)
    const refundRequest: Mutable<RefundRequest> = {
      paymentId,
      refundId,
      reference: connectorReference(reference.value.reference.reference),
      amount,
      // The PSP dedupes on this key, so a reconciliation that has to ask again
      // for a refund the PSP already holds gets that refund back instead of a
      // second one.
      idempotencyKey: refundReferenceKey(refundId)
    }
    if (command.reason !== undefined) {
      refundRequest.reason = command.reason
    }
    const settled = yield* Effect.result(connector.refund(refundRequest))
    if (settled._tag === "Success") {
      deps.store.putReference({
        attemptId: refundReferenceKey(refundId),
        connectorAccountId: reference.value.attempt.connectorAccountId,
        reference: settled.success.refundReference
      })
    }
    const state: "succeeded" | "failed" = settled._tag === "Success" ? "succeeded" : "failed"
    const account = yield* accountById(
      deps.db,
      requestedRefund.intent.merchantId,
      reference.value.attempt.connectorAccountId
    )
    const fee =
      settled._tag === "Success"
        ? feeFor(
            { amount },
            account === undefined ? undefined : feeScheduleOf(account),
            settled.success.fee
          )
        : undefined
    const final = yield* apply(deps, requestedRefund, at, (base) => ({
      _tag: "settle_refund",
      ...base,
      refundId,
      state,
      ...(fee === undefined ? undefined : { fee })
    }))
    const stored = final.refunds.find((entry) => entry.id === refundId)
    if (stored === undefined) {
      return yield* Effect.die(new Error("settle_refund did not record the refund"))
    }
    if (settled._tag === "Failure") {
      return yield* settled.failure
    }
    return { status: 201, body: encodeRefund(stored) }
  }))

/**
 * Reconciles a refund the payment recorded but never settled. The PSP's refund
 * handle decides the branch: when the handle is known the status is asked for,
 * and when it is not (the original request timed out, or the process died
 * between the request and the reply) the refund is requested again under the
 * refund's own idempotency key. Either way a terminal answer settles the refund
 * through the same state machine and ledger as the first attempt.
 */
const syncRefund = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "syncRefund" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(
    deps,
    command,
    Effect.gen(function* () {
      const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
      const refundId = yield* decode(RefundIdSchema, command.refundId)
      const at = yield* timestamp(command.now)
      const payment = yield* requirePayment(deps, paymentId)
      const refund = payment.refunds.find((entry) => entry.id === refundId)
      if (refund === undefined) {
        return yield* new ValidationFailed({
          issues: [{ path: ["refundId"], message: "refund not found on the payment" }]
        })
      }
      // A refund that already reached an end state is terminal. Asking the PSP
      // again could only contradict what was recorded.
      if (refund.state !== "pending") {
        return { status: 200, body: encodeRefund(refund) }
      }
      const attempt = referenceAttempt(deps, payment)
      if (Option.isNone(attempt)) {
        return yield* new ValidationFailed({
          issues: [{ path: ["refundId"], message: "the payment has no captured attempt to reconcile against" }]
        })
      }
      const paymentReference = connectorReference(attempt.value.reference.reference)
      const stored = deps.store
        .references()
        .find((entry) => entry.attemptId === refundReferenceKey(refundId))

      let state: "pending" | "succeeded" | "failed"
      if (stored === undefined) {
        const connector = yield* connectorFor(deps, payment, attempt.value.attempt.connectorAccountId)
        const request: Mutable<RefundRequest> = {
          paymentId,
          refundId,
          reference: paymentReference,
          amount: refund.amount,
          idempotencyKey: refundReferenceKey(refundId)
        }
        if (refund.reason !== undefined) {
          request.reason = refund.reason
        }
        const accepted = yield* connector.refund(request)
        deps.store.putReference({
          attemptId: refundReferenceKey(refundId),
          connectorAccountId: attempt.value.attempt.connectorAccountId,
          reference: accepted.refundReference
        })
        // A PSP that answered the refund request accepted it; there is no later
        // verdict to poll for.
        state = "succeeded"
      } else {
        const connector = yield* connectorFor(deps, payment, stored.connectorAccountId)
        const status = yield* connector.syncRefund({
          refundId,
          reference: paymentReference,
          refundReference: connectorReference(stored.reference)
        })
        state = status._tag
      }

      if (state === "pending") {
        return { status: 200, body: encodeRefund(refund) }
      }
      const account = yield* accountById(
        deps.db,
        payment.intent.merchantId,
        attempt.value.attempt.connectorAccountId
      )
      const fee =
        state === "succeeded"
          ? feeFor(
              { amount: refund.amount },
              account === undefined ? undefined : feeScheduleOf(account),
              undefined
            )
          : undefined
      const next = yield* apply(deps, payment, at, (base) => ({
        _tag: "settle_refund",
        ...base,
        refundId,
        state,
        ...(fee === undefined ? undefined : { fee })
      }))
      const final = next.refunds.find((entry) => entry.id === refundId)
      if (final === undefined) {
        return yield* Effect.die(new Error("settle_refund did not record the refund"))
      }
      return { status: 200, body: encodeRefund(final) }
    })
  )

const retryRecovery = (
  deps: PaymentDeps,
  command: Extract<DoCommand, { readonly _tag: "retryRecovery" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
    const at = yield* timestamp(command.now)
    const payment = yield* requirePayment(deps, paymentId)
    const nextTryAt = payment.intent.recovery?.nextTryAt
    // A retry that is early, already running or finished answers with the
    // payment as it stands: the workflow reads the state, not an error.
    if (payment.intent.state !== "recovering") {
      return { status: 200, body: encodeIntent(payment.intent) }
    }
    if (nextTryAt !== undefined && DateTime.toEpochMillis(at) < DateTime.toEpochMillis(nextTryAt)) {
      return { status: 200, body: encodeIntent(payment.intent) }
    }
    const resumed = yield* apply(deps, payment, at, (base) => ({ _tag: "resume_recovery", ...base }))
    const charged = yield* Effect.result(
      authorize(
        deps,
        resumed,
        at,
        `recovery:${paymentId}:${command.idempotencyKey}`,
        // A retry charges in the mode the payment was made in.
        deps.store.keyMode() ?? command.keyMode ?? "test",
        { recovery: true }
      )
    )
    // A plan that stops leaves the payment failed, committed by authorize. The
    // workflow wants that intent, so the run ends cleanly instead of failing.
    const settled = charged._tag === "Success" ? charged.success : yield* requirePayment(deps, paymentId)
    return { status: 200, body: encodeIntent(settled.intent) }
  }))

export const execute = (
  deps: PaymentDeps,
  command: DoCommand
): Effect.Effect<DoResult, never, HttpClient.HttpClient> => {
  switch (command._tag) {
    case "create":
      return create(deps, command)
    case "get":
      return Effect.gen(function* () {
        const paymentId = yield* decode(PaymentIdSchema, command.paymentId)
        const payment = yield* requirePayment(deps, paymentId)
        return respond(200, encodeIntent(payment.intent))
      }).pipe(
        Effect.catchTag("ValidationFailed", (error) => Effect.succeed(fail(error))),
        Effect.catchTag("PaymentNotFound", (error) => Effect.succeed(fail(error)))
      )
    case "attach":
      return attach(deps, command)
    case "confirm":
      return confirm(deps, command)
    case "capture":
      return capture(deps, command)
    case "cancel":
      return cancel(deps, command)
    case "refund":
      return refund(deps, command)
    case "syncRefund":
      return syncRefund(deps, command)
    case "retryRecovery":
      return retryRecovery(deps, command)
    default: {
      const unreachable: never = command
      return Effect.sync(() => fail(new ValidationFailed({ issues: [{ path: [], message: String(unreachable) }] })))
    }
  }
}
