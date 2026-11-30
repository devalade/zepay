import { Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import type {
  ConnectorShape,
  ConnectorSyncStatus,
  PayoutSyncResult,
  ProviderTransaction,
  RefundSyncStatus
} from "@zepay/connectors"
import { connectorReference } from "@zepay/connectors"
import type {
  DomainError,
  IdGeneratorShape,
  MismatchKind,
  MismatchSide,
  Money,
  PaymentIntent,
  PaymentState,
  ReconciliationMismatch,
  ReconciliationRunState,
  ReconciliationSubject,
  Refund
} from "@zepay/domain"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  MerchantId as MerchantIdSchema,
  PaymentId as PaymentIdSchema,
  PaymentIntent as PaymentIntentSchema,
  Payout as PayoutSchemaValue,
  ReconciliationMismatch as ReconciliationMismatchSchema,
  ReconciliationRunId as ReconciliationRunIdSchema,
  ReconciliationRunState as ReconciliationRunStateSchema,
  Refund as RefundSchema,
  RefundId as RefundIdSchema,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import { compareSides } from "@zepay/core"
import { accountByAnyId } from "../db/connector-accounts.ts"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import {
  dayPayments,
  dayPayouts,
  dayRefunds,
  failRun,
  finishRun,
  insertMismatch,
  markRunRunning,
  paymentIdOfReference,
  paymentReferenceFor,
  payoutIdOfReference,
  refundIdOfReference,
  runById,
  saveProgress
} from "../db/reconciliation.ts"
import type { ReconciliationRunRow } from "../db/reconciliation.ts"
import { insertNamedEvent } from "../db/webhooks.ts"
import { enqueueNamedDeliveries } from "../webhooks/outbound.ts"
import { connectorForRow } from "../connectors/cache.ts"
import { vaultKeyOf } from "../sealing.ts"
import { nowIso } from "../time.ts"
import { isTransientConnectorError } from "../workflows/steps.ts"

export const reconciliationBatchSize = 20

const dayStart = (day: string): string => `${day}T00:00:00.000Z`

const nextDay = (day: string): string => {
  const start = Date.parse(dayStart(day))
  return new Date(start + 24 * 60 * 60 * 1000).toISOString()
}

const decodeIntent = Schema.decodeUnknownOption(Schema.fromJsonString(PaymentIntentSchema))

const decodeRefund = Schema.decodeUnknownOption(Schema.fromJsonString(RefundSchema))

const decodePayout = Schema.decodeUnknownOption(Schema.fromJsonString(PayoutSchemaValue))

const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const decodeRunId = Schema.decodeUnknownSync(ReconciliationRunIdSchema)
const decodeRunState = Schema.decodeUnknownSync(ReconciliationRunStateSchema)
const decodeAccountId = Schema.decodeUnknownSync(ConnectorAccountIdSchema)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantIdSchema)
const decodePaymentId = Schema.decodeUnknownSync(PaymentIdSchema)
const decodeRefundId = Schema.decodeUnknownSync(RefundIdSchema)

const encodeMismatch = Schema.encodeSync(ReconciliationMismatchSchema)

const retryOnce = <A>(effect: Effect.Effect<A, DomainError, HttpClient.HttpClient>) =>
  Effect.retry(effect, { times: 1, while: isTransientConnectorError })

const zepayStatus = (state: PaymentState): string => {
  switch (state) {
    case "succeeded":
      return "succeeded"
    case "failed":
      return "failed"
    case "canceled":
      return "canceled"
    default:
      return "pending"
  }
}

const providerPaymentStatus = (status: ConnectorSyncStatus): string => {
  switch (status._tag) {
    case "captured":
    case "partially_captured":
      return "succeeded"
    case "canceled":
      return "canceled"
    case "declined":
      return "failed"
    default:
      return "pending"
  }
}

const feeFields = (fee: Money | undefined): MismatchSide =>
  fee === undefined ? {} : { feeMinor: fee.amount }

const zepayPaymentSide = (intent: PaymentIntent, connectorAccountId: string): MismatchSide => {
  const attempt = intent.attempts
    .slice()
    .reverse()
    .find((entry) => entry.connectorAccountId === connectorAccountId)
  return {
    status: zepayStatus(intent.state),
    amountMinor: intent.amount.amount,
    currency: intent.amount.currency,
    ...feeFields(attempt?.fee?.amount)
  }
}

const providerPaymentSide = (status: ConnectorSyncStatus, fee: Money | undefined): MismatchSide => {
  const base: MismatchSide = {
    status: providerPaymentStatus(status),
    ...feeFields(fee)
  }
  switch (status._tag) {
    case "captured":
      return { ...base, amountMinor: status.amount.amount, currency: status.amount.currency }
    case "partially_captured":
      return {
        ...base,
        amountMinor: status.authorizedAmount.amount,
        currency: status.authorizedAmount.currency
      }
    case "authorized":
      return { ...base, amountMinor: status.amount.amount, currency: status.amount.currency }
    default:
      return base
  }
}

const zepayRefundSide = (refund: Refund): MismatchSide => ({
  status: refund.state,
  amountMinor: refund.amount.amount,
  currency: refund.amount.currency,
  ...feeFields(refund.fee?.amount)
})

const providerRefundSide = (status: RefundSyncStatus): MismatchSide =>
  status._tag === "succeeded"
    ? {
        status: "succeeded",
        amountMinor: status.amount.amount,
        currency: status.amount.currency
      }
    : { status: status._tag }

const unknownReference = (error: DomainError): boolean => {
  switch (error._tag) {
    case "ConnectorInvalidRequest":
      return error.field === "reference"
    case "ConnectorUnexpectedResponse":
      return error.status === 404
    default:
      return false
  }
}

const unknownRefundReference = (error: DomainError): boolean => {
  switch (error._tag) {
    case "ConnectorInvalidRequest":
      return error.field === "refundReference"
    case "ConnectorUnexpectedResponse":
      return error.status === 404
    default:
      return false
  }
}

/** The provider does not offer refunds, so its refusal is not a difference. */
const refusesRefunds = (error: DomainError): boolean =>
  error._tag === "ConnectorInvalidRequest" && error.field === "refund"

const rateLimited = (error: DomainError): number | undefined =>
  error._tag === "ConnectorRateLimited" ? error.retryAfterMs : undefined

export interface MismatchDraft {
  readonly kind: MismatchKind
  readonly subject: ReconciliationSubject
  readonly reference: string
  readonly paymentId?: string | undefined
  readonly refundId?: string | undefined
  readonly zepay: MismatchSide
  readonly provider: MismatchSide
}

interface BatchContext {
  readonly env: Env
  readonly run: ReconciliationRunRow
  readonly connector: ConnectorShape
  readonly ids: IdGeneratorShape
}

const record = (context: BatchContext, draft: MismatchDraft): Effect.Effect<void> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    const id = yield* context.ids.reconciliationMismatchId()
    const runId = decodeRunId(context.run.id)
    const connectorAccountId = decodeAccountId(context.run.connector_account_id)
    const inserted = yield* insertMismatch(context.env.DB, {
      id,
      runId,
      merchantId: context.run.merchant_id,
      connectorAccountId,
      day: context.run.day,
      kind: draft.kind,
      subject: draft.subject,
      reference: draft.reference,
      paymentId: draft.paymentId,
      refundId: draft.refundId,
      zepay: draft.zepay,
      provider: draft.provider,
      at
    })
    if (!inserted) {
      return
    }
    const mismatch: ReconciliationMismatch = {
      id,
      runId,
      connectorAccountId,
      day: context.run.day,
      kind: draft.kind,
      subject: draft.subject,
      reference: draft.reference,
      ...(draft.paymentId === undefined
        ? undefined
        : { paymentId: decodePaymentId(draft.paymentId) }),
      ...(draft.refundId === undefined
        ? undefined
        : { refundId: decodeRefundId(draft.refundId) }),
      zepay: draft.zepay,
      provider: draft.provider,
      state: "open",
      createdAt: decodeTimestamp(at)
    }
    const eventId = yield* context.ids.eventId()
    yield* insertNamedEvent(context.env.DB, {
      eventId,
      merchantId: context.run.merchant_id,
      type: "reconciliation.mismatch_found",
      dataJson: JSON.stringify(encodeMismatch(mismatch)),
      at
    })
    yield* enqueueNamedDeliveries(
      { db: context.env.DB, ids: context.ids, webhooksOut: context.env.WEBHOOKS_OUT },
      decodeMerchantId(context.run.merchant_id),
      eventId,
      ["reconciliation.mismatch_found"],
      at
    )
  })

export interface RecordOutcome {
  readonly compared: number
  readonly matched: number
  readonly kinds: ReadonlyArray<MismatchKind>
  readonly retryAfterMs?: number
  /** A record whose provider answer was unknown, so nothing was compared. */
  readonly skipped: number
}

const emptyOutcome = (): RecordOutcome => ({ compared: 0, matched: 0, kinds: [], skipped: 0 })

const reconcilePayment = (
  context: BatchContext,
  row: { readonly id: string; readonly intent_json: string }
): Effect.Effect<RecordOutcome, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const intent = decodeIntent(row.intent_json)
    if (Option.isNone(intent)) {
      return emptyOutcome()
    }
    const reference = yield* paymentReferenceFor(
      context.env.DB,
      context.run.connector_account_id,
      row.id
    )
    if (reference === undefined) {
      return emptyOutcome()
    }
    const answer = yield* Effect.result(
      retryOnce(context.connector.sync({ reference: connectorReference(reference) }))
    )
    if (answer._tag === "Failure") {
      const limited = rateLimited(answer.failure)
      if (limited !== undefined) {
        return { ...emptyOutcome(), retryAfterMs: limited }
      }
      if (!unknownReference(answer.failure)) {
        return { ...emptyOutcome(), skipped: 1 }
      }
      const zepay = zepayPaymentSide(intent.value, context.run.connector_account_id)
      yield* record(context, {
        kind: "missing_at_provider",
        subject: "payin",
        reference,
        paymentId: row.id,
        zepay,
        provider: {}
      })
      return { compared: 1, matched: 0, kinds: ["missing_at_provider"], skipped: 0 }
    }
    const zepay = zepayPaymentSide(intent.value, context.run.connector_account_id)
    const provider = providerPaymentSide(answer.success.status, answer.success.fee)
    const kinds = compareSides(zepay, provider)
    for (const kind of kinds) {
      yield* record(context, {
        kind,
        subject: "payin",
        reference,
        paymentId: row.id,
        zepay,
        provider
      })
    }
    return { compared: 1, matched: kinds.length === 0 ? 1 : 0, kinds, skipped: 0 }
  })

const reconcileRefund = (
  context: BatchContext,
  row: { readonly id: string; readonly intent_id: string; readonly refund_json: string; readonly reference: string }
): Effect.Effect<RecordOutcome, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const refund = decodeRefund(row.refund_json)
    if (Option.isNone(refund)) {
      return emptyOutcome()
    }
    const paymentReference = yield* paymentReferenceFor(
      context.env.DB,
      context.run.connector_account_id,
      row.intent_id
    )
    if (paymentReference === undefined) {
      return emptyOutcome()
    }
    const answer = yield* Effect.result(
      retryOnce(
        context.connector.syncRefund({
          refundId: refund.value.id,
          reference: connectorReference(paymentReference),
          refundReference: row.reference
        })
      )
    )
    if (answer._tag === "Failure") {
      const limited = rateLimited(answer.failure)
      if (limited !== undefined) {
        return { ...emptyOutcome(), retryAfterMs: limited }
      }
      if (refusesRefunds(answer.failure)) {
        return emptyOutcome()
      }
      if (!unknownRefundReference(answer.failure)) {
        return { ...emptyOutcome(), skipped: 1 }
      }
      yield* record(context, {
        kind: "missing_at_provider",
        subject: "refund",
        reference: row.reference,
        refundId: row.id,
        paymentId: row.intent_id,
        zepay: zepayRefundSide(refund.value),
        provider: {}
      })
      return { compared: 1, matched: 0, kinds: ["missing_at_provider"], skipped: 0 }
    }
    const zepay = zepayRefundSide(refund.value)
    const provider = providerRefundSide(answer.success)
    const kinds = compareSides(zepay, provider)
    for (const kind of kinds) {
      yield* record(context, {
        kind,
        subject: "refund",
        reference: row.reference,
        refundId: row.id,
        paymentId: row.intent_id,
        zepay,
        provider
      })
    }
    return { compared: 1, matched: kinds.length === 0 ? 1 : 0, kinds, skipped: 0 }
  })

const zepayPayoutSide = (payout: {
  readonly state: "pending" | "processing" | "succeeded" | "failed"
  readonly amount: Money
  readonly fee?: { readonly amount: Money }
}): MismatchSide => ({
  status: payout.state === "succeeded" ? "succeeded" : payout.state === "failed" ? "failed" : "pending",
  amountMinor: payout.amount.amount,
  currency: payout.amount.currency,
  ...feeFields(payout.fee?.amount)
})

const providerPayoutSide = (status: PayoutSyncResult): MismatchSide => {
  switch (status._tag) {
    case "accepted":
      return { status: "pending" }
    case "succeeded":
      return {
        status: "succeeded",
        amountMinor: status.amount.amount,
        currency: status.amount.currency
      }
    case "failed":
      return { status: "failed" }
  }
}

const reconcilePayout = (
  context: BatchContext,
  row: { readonly id: string; readonly payout_json: string; readonly reference: string }
): Effect.Effect<RecordOutcome, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const decoded = decodePayout(row.payout_json)
    if (Option.isNone(decoded)) {
      return emptyOutcome()
    }
    const payout = decoded.value
    const connectorAccountId = decodeAccountId(context.run.connector_account_id)
    const attempt = payout.attempts
      .slice()
      .reverse()
      .find((entry) => entry.connectorAccountId === connectorAccountId)
    if (attempt === undefined) {
      return emptyOutcome()
    }
    const syncPayout = context.connector.syncPayout
    if (syncPayout === undefined) {
      return emptyOutcome()
    }
    const answer = yield* Effect.result(
      retryOnce(
        syncPayout({
          payoutId: payout.id,
          connectorAccountId,
          amount: payout.amount,
          recipient: payout.recipient,
          idempotencyKey: `${payout.id}:${attempt.id}`,
          reference: connectorReference(row.reference),
          ...(payout.reason === undefined ? undefined : { reason: payout.reason })
        })
      )
    )
    if (answer._tag === "Failure") {
      const limited = rateLimited(answer.failure)
      if (limited !== undefined) {
        return { ...emptyOutcome(), retryAfterMs: limited }
      }
      return { ...emptyOutcome(), skipped: 1 }
    }
    const zepay = zepayPayoutSide(payout)
    const provider = providerPayoutSide(answer.success)
    const kinds = compareSides(zepay, provider)
    for (const kind of kinds) {
      yield* record(context, {
        kind,
        subject: "payout",
        reference: row.reference,
        zepay,
        provider
      })
    }
    return { compared: 1, matched: kinds.length === 0 ? 1 : 0, kinds, skipped: 0 }
  })

const providerSideOf = (transaction: ProviderTransaction): MismatchSide => ({
  status: transaction.status,
  amountMinor: transaction.amountMinor,
  ...(transaction.currency === undefined ? undefined : { currency: transaction.currency }),
  ...(transaction.feeMinor === undefined ? undefined : { feeMinor: transaction.feeMinor })
})

const providerOnlyMismatches = (
  context: BatchContext,
  transactions: ReadonlyArray<ProviderTransaction>
): Effect.Effect<ReadonlyArray<MismatchKind>> =>
  Effect.gen(function* () {
    const kinds: Array<MismatchKind> = []
    for (const transaction of transactions) {
      const accountId = context.run.connector_account_id
      const known =
        transaction.kind === "payin"
          ? yield* paymentIdOfReference(context.env.DB, accountId, transaction.reference)
          : transaction.kind === "refund"
            ? yield* refundIdOfReference(context.env.DB, accountId, transaction.reference)
            : yield* payoutIdOfReference(context.env.DB, accountId, transaction.reference)
      if (known !== undefined) {
        continue
      }
      yield* record(context, {
        kind: "missing_in_zepay",
        subject: transaction.kind,
        reference: transaction.reference,
        zepay: {},
        provider: providerSideOf(transaction)
      })
      kinds.push("missing_in_zepay")
    }
    return kinds
  })

export interface BatchOutcome {
  readonly runId: string
  readonly state: ReconciliationRunState
  readonly checked: number
  readonly matched: number
  readonly mismatches: number
  readonly done: boolean
  readonly retryAfterMs?: number
}

const outcomeOf = (run: ReconciliationRunRow, done: boolean): BatchOutcome => ({
  runId: run.id,
  state: decodeRunState(run.state === "completed" || run.state === "failed" ? run.state : "running"),
  checked: run.checked,
  matched: run.matched,
  mismatches: run.mismatches,
  done
})

const failWith = (env: Env, run: ReconciliationRunRow, reason: string): Effect.Effect<BatchOutcome> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    yield* failRun(env.DB, run.id, reason, at)
    return {
      runId: run.id,
      state: "failed",
      checked: run.checked,
      matched: run.matched,
      mismatches: run.mismatches,
      done: true
    }
  })

/**
 * One workflow step: reconciles the next slice of one run and commits its
 * cursor with the mismatches it found. A run that stops between two steps
 * resumes from that cursor instead of starting the day over.
 */
export const reconcileNextBatch = Effect.fn("reconciliation.reconcileNextBatch")(function* (
  env: Env,
  runId: string,
  ids: IdGeneratorShape,
  options?: { readonly batchSize?: number }
): Effect.fn.Return<BatchOutcome, never, HttpClient.HttpClient> {
  const run = yield* runById(env.DB, runId)
  if (run === undefined) {
    return { runId, state: "failed", checked: 0, matched: 0, mismatches: 0, done: true }
  }
  if (run.state === "completed" || run.state === "failed") {
    return outcomeOf(run, true)
  }
  yield* markRunRunning(env.DB, run.id)
  const account: ConnectorAccountRow | undefined = yield* accountByAnyId(
    env.DB,
    decodeAccountId(run.connector_account_id)
  )
  if (account === undefined) {
    return yield* failWith(env, run, "the provider account was removed before the run finished")
  }
  const key = vaultKeyOf(env)
  if (Option.isNone(key)) {
    return yield* failWith(env, run, "the vault key is missing")
  }
  const built = yield* Effect.result(connectorForRow(account, key.value))
  if (built._tag === "Failure") {
    return yield* failWith(env, run, "the provider account credentials could not be read")
  }
  const context: BatchContext = { env, run, connector: built.success, ids }
  const batchSize = options?.batchSize ?? reconciliationBatchSize
  const range = { from: dayStart(run.day), to: nextDay(run.day), cursor: run.cursor ?? "", limit: batchSize }

  switch (run.phase) {
    case "refunds": {
      const rows = yield* dayRefunds(env.DB, run.connector_account_id, range)
      let compared = 0
      let matched = 0
      let mismatches = 0
      let retryAfterMs: number | undefined
      let lastProcessed: string | undefined
      for (const row of rows) {
        const outcome = yield* reconcileRefund(context, row)
        if (outcome.retryAfterMs !== undefined) {
          retryAfterMs = outcome.retryAfterMs
          break
        }
        compared += outcome.compared
        matched += outcome.matched
        mismatches += outcome.kinds.length
        lastProcessed = row.id
      }
      const next = run.checked + compared
      const nextMatched = run.matched + matched
      const nextMismatches = run.mismatches + mismatches
      const exhausted = retryAfterMs === undefined && rows.length < batchSize
      yield* saveProgress(env.DB, {
        id: run.id,
        phase: exhausted ? "payouts" : "refunds",
        cursor: exhausted ? null : (lastProcessed ?? run.cursor),
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches
      })
      return {
        runId: run.id,
        state: "running",
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches,
        done: false,
        ...(retryAfterMs === undefined ? undefined : { retryAfterMs })
      }
    }
    case "payouts": {
      const rows = yield* dayPayouts(env.DB, run.connector_account_id, range)
      let compared = 0
      let matched = 0
      let mismatches = 0
      let retryAfterMs: number | undefined
      let lastProcessed: string | undefined
      for (const row of rows) {
        const outcome = yield* reconcilePayout(context, row)
        if (outcome.retryAfterMs !== undefined) {
          retryAfterMs = outcome.retryAfterMs
          break
        }
        compared += outcome.compared
        matched += outcome.matched
        mismatches += outcome.kinds.length
        lastProcessed = row.id
      }
      const next = run.checked + compared
      const nextMatched = run.matched + matched
      const nextMismatches = run.mismatches + mismatches
      const exhausted = retryAfterMs === undefined && rows.length < batchSize
      yield* saveProgress(env.DB, {
        id: run.id,
        phase: exhausted ? "history" : "payouts",
        cursor: exhausted ? null : (lastProcessed ?? run.cursor),
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches
      })
      return {
        runId: run.id,
        state: "running",
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches,
        done: false,
        ...(retryAfterMs === undefined ? undefined : { retryAfterMs })
      }
    }
    case "history": {
      const list = context.connector.listTransactions
      if (list === undefined) {
        const at = yield* nowIso
        yield* finishRun(
          env.DB,
          {
            id: run.id,
            phase: "completed",
            cursor: null,
            checked: run.checked,
            matched: run.matched,
            mismatches: run.mismatches
          },
          at
        )
        return { ...outcomeOf({ ...run, state: "completed" }, true) }
      }
      const history = yield* Effect.result(list({ from: run.day, to: run.day }))
      if (history._tag === "Failure") {
        return yield* failWith(env, run, "the provider history could not be read")
      }
      const kinds = yield* providerOnlyMismatches(context, history.success)
      const at = yield* nowIso
      const nextMismatches = run.mismatches + kinds.length
      yield* finishRun(
        env.DB,
        {
          id: run.id,
          phase: "completed",
          cursor: null,
          checked: run.checked,
          matched: run.matched,
          mismatches: nextMismatches
        },
        at
      )
      return {
        runId: run.id,
        state: "completed",
        checked: run.checked,
        matched: run.matched,
        mismatches: nextMismatches,
        done: true
      }
    }
    default: {
      const rows = yield* dayPayments(env.DB, run.connector_account_id, range)
      let compared = 0
      let matched = 0
      let mismatches = 0
      let retryAfterMs: number | undefined
      let lastProcessed: string | undefined
      for (const row of rows) {
        const outcome = yield* reconcilePayment(context, row)
        if (outcome.retryAfterMs !== undefined) {
          retryAfterMs = outcome.retryAfterMs
          break
        }
        compared += outcome.compared
        matched += outcome.matched
        mismatches += outcome.kinds.length
        lastProcessed = row.id
      }
      const next = run.checked + compared
      const nextMatched = run.matched + matched
      const nextMismatches = run.mismatches + mismatches
      const exhausted = retryAfterMs === undefined && rows.length < batchSize
      yield* saveProgress(env.DB, {
        id: run.id,
        phase: exhausted ? "refunds" : "payments",
        cursor: exhausted ? null : (lastProcessed ?? run.cursor),
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches
      })
      return {
        runId: run.id,
        state: "running",
        checked: next,
        matched: nextMatched,
        mismatches: nextMismatches,
        done: false,
        ...(retryAfterMs === undefined ? undefined : { retryAfterMs })
      }
    }
  }
})
