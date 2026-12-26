import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, PaymentCancelRequest, PaymentCaptureRequest, PaymentCreateRequest, RefundCreateRequest, ZepayApi } from "@zepay/api-spec"
import type { PaymentFraudRequest, PaymentPage, PaymentView } from "@zepay/api-spec"
import {
  IdempotencyConflict,
  IdGenerator,
  makeMoney,
  Money as MoneySchema,
  PaymentId as PaymentIdSchema,
  PaymentIntent as PaymentIntentSchema,
  RefundId as RefundIdSchema,
  Refund as RefundSchema,
  Timestamp as TimestampSchema,
  ValidationFailed
} from "@zepay/domain"
import type { DomainError, MerchantId, PaymentIntent } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { failWire } from "./auth.ts"
import { nowIso } from "../time.ts"
import { paymentHere } from "../payments/here.ts"
import { send, intentOf, refundOf, requestHash } from "../payments/client.ts"
import { blockShopper, recordReview, recordSellerVerdict } from "../fraud/verdict.ts"
import { startRecovery } from "../payments/recovery.ts"
import { listPayments, countPayments, countRefunds, refundRow, aftermathOf } from "../db/payments.ts"
import {
  completeIdempotency,
  findIdempotency,
  reserveIdempotency,
  reservedStatusCode
} from "../db/idempotency.ts"
import type { IdempotencyRow } from "../db/idempotency.ts"
import type { AftermathRow, ListedPaymentRow } from "../db/payments.ts"
import type { DoCommand } from "../payments/protocol.ts"
import type { Mutable } from "../optional.ts"

const encodeTimestamp = Schema.encodeSync(TimestampSchema)
const decodePaymentId = Schema.decodeUnknownSync(PaymentIdSchema)
const decodeRefundId = Schema.decodeUnknownSync(RefundIdSchema)

export const run = <A, R>(effect: Effect.Effect<A, DomainError, R>) =>
  effect.pipe(Effect.catch((error) => failWire(error)))

// A refund is always in its payment's currency.
const viewOf = (intent: PaymentIntent, after: AftermathRow | undefined): PaymentView => {
  const refunded = after?.refunded_minor ?? undefined
  const dispute = after?.dispute ?? undefined
  return {
    ...intent,
    ...(refunded === undefined ? undefined : { refunded: makeMoney(BigInt(refunded), intent.amount.currency) }),
    ...(after?.seller_verdict === "fraud" ? { markedFraud: true as const } : undefined),
    ...(dispute === undefined ? undefined : { dispute })
  }
}

const page = (rows: ReadonlyArray<ListedPaymentRow>, limit: number): PaymentPage => {
  const visible = rows.slice(0, limit)
  const data = visible.map((row) =>
    viewOf(Schema.decodeUnknownSync(PaymentIntentSchema)(JSON.parse(row.intent_json)), row)
  )
  const last = visible.at(-1)
  return rows.length > limit && last !== undefined
    ? { data, hasMore: true, nextCursor: last.id }
    : { data, hasMore: false }
}

export const storedIntent = (row: IdempotencyRow): Effect.Effect<PaymentIntent> =>
  Schema.decodeUnknownEffect(PaymentIntentSchema)(JSON.parse(row.response_json)).pipe(Effect.orDie)

/**
 * Claims the key, or returns the row a concurrent duplicate claimed first. The
 * payment id is minted before the claim so the row names the one payment both
 * requests will address, even if the claimer dies before the side effect.
 */
export const claimIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string,
  hash: string
): Effect.Effect<IdempotencyRow, never, IdGenerator> =>
  Effect.gen(function* () {
    const ids = yield* IdGenerator
    const reservation: IdempotencyRow = {
      merchant_id: merchantId,
      key,
      request_hash: hash,
      payment_id: yield* ids.paymentId(),
      status_code: reservedStatusCode,
      response_json: "",
      created_at: yield* nowIso
    }
    if (yield* reserveIdempotency(db, reservation)) {
      return reservation
    }
    const held = yield* findIdempotency(db, merchantId, key)
    if (held === undefined) {
      return yield* Effect.die(new Error(`idempotency key ${key} is missing after a lost reservation`))
    }
    return held
  })

export const PaymentsLive = HttpApiBuilder.group(ZepayApi, "payments", (handlers) =>
  handlers
    .handle("create", ({ headers, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const keyMode = yield* CurrentKeyMode
          const body = JSON.stringify(Schema.encodeSync(PaymentCreateRequest)(payload))
          const key = headers["Idempotency-Key"]
          const hash = yield* requestHash(`create:${body}`)

          // `create` is the one command whose target payment does not exist yet,
          // so its replay record lives in D1. The row is written before any side
          // effect and carries the payment id, so a duplicate addresses the same
          // PaymentDO and the DO answers it with the first request's response.
          const seen = yield* findIdempotency(env.DB, merchantId, key)
          if (seen !== undefined && seen.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          if (seen !== undefined && seen.status_code !== reservedStatusCode) {
            const stored = yield* storedIntent(seen)
            yield* startRecovery(env, stored)
            return stored
          }
          const row = seen ?? (yield* claimIdempotency(env.DB, merchantId, key, hash))
          if (row.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          const result = yield* send(env, decodePaymentId(row.payment_id), {
            _tag: "create",
            paymentId: row.payment_id,
            merchantId,
            request: body,
            keyMode,
            idempotencyKey: key,
            requestHash: hash,
            now: yield* nowIso
          })
          const intent = yield* intentOf(result)
          yield* completeIdempotency(env.DB, merchantId, key, result.status, result.body)
          yield* startRecovery(env, intent)
          return intent
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          yield* paymentHere(env, params.id)
          const intent = yield* intentOf(
            yield* send(env, params.id, { _tag: "get", paymentId: params.id })
          )
          return viewOf(intent, yield* aftermathOf(env.DB, merchantId, intent.id))
        })
      )
    )
    .handle("list", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listPayments(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            limit,
            cursor: query.cursor,
            q: query.q,
            state: query.state,
            group: query.group,
            currency: query.currency,
            connectorAccountId: query.connectorAccountId,
            method: query.method,
            createdAfter:
              query.createdAfter === undefined ? undefined : encodeTimestamp(query.createdAfter),
            createdBefore:
              query.createdBefore === undefined ? undefined : encodeTimestamp(query.createdBefore)
          })
          return page(rows, limit)
        })
      )
    )
    .handle("counts", ({ query }) =>
      run(
        Effect.gen(function*() {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const counts = yield* countPayments(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            q: query.q,
            currency: query.currency,
            connectorAccountId: query.connectorAccountId,
            method: query.method,
            createdAfter:
              query.createdAfter === undefined ? undefined : encodeTimestamp(query.createdAfter),
            createdBefore:
              query.createdBefore === undefined ? undefined : encodeTimestamp(query.createdBefore)
          })
          return {
            all: counts?.all_count ?? 0,
            succeeded: counts?.succeeded ?? 0,
            declined: counts?.declined ?? 0,
            failed: counts?.failed ?? 0,
            recovering: counts?.recovering ?? 0,
            inReview: counts?.in_review ?? 0,
            needsAction: counts?.needs_action ?? 0,
            canceled: counts?.canceled ?? 0,
            refunded: counts?.refunded ?? 0,
            needsYou: counts?.needs_you ?? 0,
            waiting: counts?.waiting ?? 0
          }
        })
      )
    )
    .handle("confirm", ({ headers, params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const keyMode = yield* CurrentKeyMode
          yield* paymentHere(env, params.id)
          const result = yield* send(env, params.id, {
            _tag: "confirm",
            paymentId: params.id,
            keyMode,
            idempotencyKey: headers["Idempotency-Key"],
            requestHash: yield* requestHash(`confirm:${params.id}`),
            now: yield* nowIso
          })
          const intent = yield* intentOf(result)
          yield* startRecovery(env, intent)
          return intent
        })
      )
    )
    .handle("capture", ({ headers, params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const body = JSON.stringify(Schema.encodeSync(PaymentCaptureRequest)(payload))
          yield* paymentHere(env, params.id)
          const result = yield* send(env, params.id, {
            _tag: "capture",
            paymentId: params.id,
            amount: body,
            idempotencyKey: headers["Idempotency-Key"],
            requestHash: yield* requestHash(`capture:${params.id}:${body}`),
            now: yield* nowIso
          })
          const intent = yield* intentOf(result)
          yield* recordReview(env, intent, yield* CurrentKeyMode, "approved")
          return intent
        })
      )
    )
    .handle("cancel", ({ headers, params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const body = JSON.stringify(Schema.encodeSync(PaymentCancelRequest)(payload))
          yield* paymentHere(env, params.id)
          const result = yield* send(env, params.id, {
            _tag: "cancel",
            paymentId: params.id,
            reason: body,
            idempotencyKey: headers["Idempotency-Key"],
            requestHash: yield* requestHash(`cancel:${params.id}:${body}`),
            now: yield* nowIso
          })
          const intent = yield* intentOf(result)
          yield* recordReview(env, intent, yield* CurrentKeyMode, "refused")
          return intent
        })
      )
    )
    .handle("markFraud", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const { block = false, fraud }: PaymentFraudRequest = payload
          yield* paymentHere(env, params.id)
          const intent = yield* intentOf(
            yield* send(env, params.id, { _tag: "get", paymentId: params.id })
          )
          yield* recordSellerVerdict(env, intent, yield* CurrentKeyMode, fraud ? "fraud" : undefined)
          if (block || !fraud) {
            yield* blockShopper(env.DB, intent, fraud)
          }
          return viewOf(intent, yield* aftermathOf(env.DB, merchantId, intent.id))
        })
      )
    )
)

export const RefundsLive = HttpApiBuilder.group(ZepayApi, "refunds", (handlers) =>
  handlers
    .handle("create", ({ headers, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          yield* paymentHere(env, payload.paymentId)
          const ids = yield* IdGenerator
          const refundId = yield* ids.refundId()
          const body = JSON.stringify(Schema.encodeSync(RefundCreateRequest)(payload))
          // The hash covers what the caller sent, never the id this request
          // minted: a retry of the same body has to hash the same, and the DO
          // answers that retry with the stored refund before it uses this id.
          const refundCommand: Mutable<Extract<DoCommand, { readonly _tag: "refund" }>> = {
            _tag: "refund",
            paymentId: payload.paymentId,
            refundId,
            idempotencyKey: headers["Idempotency-Key"],
            requestHash: yield* requestHash(`refund:${payload.paymentId}:${body}`),
            now: yield* nowIso
          }
          if (payload.amount !== undefined) {
            refundCommand.amount = JSON.stringify(Schema.encodeSync(MoneySchema)(payload.amount))
          }
          if (payload.reason !== undefined) {
            refundCommand.reason = payload.reason
          }
          const result = yield* send(env, payload.paymentId, refundCommand)
          return yield* refundOf(result)
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* refundRow(env.DB, decodeRefundId(params.id))
          if (row === undefined || row.merchant_id !== merchantId) {
            return yield* Effect.fail(
              new ValidationFailed({ issues: [{ path: ["id"], message: "refund was not found" }] })
            )
          }
          yield* paymentHere(env, decodePaymentId(row.intent_id))
          return yield* Schema.decodeUnknownEffect(RefundSchema)(JSON.parse(row.refund_json)).pipe(
            Effect.orDie
          )
        })
      )
    )
    .handle("counts", () =>
      run(
        Effect.gen(function*() {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const counts = yield* countRefunds(env.DB, merchantId, yield* CurrentKeyMode)
          return {
            all: counts?.all_count ?? 0,
            succeeded: counts?.succeeded ?? 0,
            pending: counts?.pending ?? 0,
            failed: counts?.failed ?? 0
          }
        })
      )
    )
)
