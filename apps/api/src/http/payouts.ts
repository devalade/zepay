import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import {
  CurrentKeyMode,
  CurrentMerchant,
  PayoutCreateRequest,
  ZepayApi
} from "@zepay/api-spec"
import type { PayoutPage } from "@zepay/api-spec"
import {
  IdempotencyConflict,
  IdGenerator,
  Payout as PayoutSchema,
  PayoutId as PayoutIdSchema,
  PayoutNotFound,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import type { DomainError, MerchantId, Payout } from "@zepay/domain"
import { requireConfirmation } from "../auth/confirmation.ts"
import { Bindings } from "../env.ts"
import { failWire } from "./auth.ts"
import { nowIso } from "../time.ts"
import { sendPayout, payoutOf } from "../payouts/client.ts"
import { countPayouts, listPayouts, payoutRowOf } from "../db/payouts.ts"
import {
  completePayoutIdempotency,
  findPayoutIdempotency,
  payoutReservedStatusCode,
  reservePayoutIdempotency
} from "../db/payout-idempotency.ts"
import type { PayoutIdempotencyRow } from "../db/payout-idempotency.ts"
import { requestHash } from "../payments/client.ts"
import { tellSecurity } from "../telemetry/security.ts"

const encodeTimestamp = Schema.encodeSync(TimestampSchema)
const decodePayoutId = Schema.decodeUnknownSync(PayoutIdSchema)

export const run = <A, R>(effect: Effect.Effect<A, DomainError, R>) =>
  effect.pipe(Effect.catch((error) => failWire(error)))

const page = (
  rows: ReadonlyArray<{ readonly id: string; readonly payout_json: string }>,
  limit: number
): PayoutPage => {
  const visible = rows.slice(0, limit)
  const data: ReadonlyArray<Payout> = visible.map((row) =>
    Schema.decodeUnknownSync(PayoutSchema)(JSON.parse(row.payout_json))
  )
  const last = visible.at(-1)
  return rows.length > limit && last !== undefined
    ? { data, hasMore: true, nextCursor: last.id }
    : { data, hasMore: false }
}

const storedPayout = (row: PayoutIdempotencyRow): Effect.Effect<Payout> =>
  Schema.decodeUnknownEffect(PayoutSchema)(JSON.parse(row.response_json)).pipe(Effect.orDie)

/**
 * Claims the key before any side effect, minting the payout id that both the
 * claimer and a duplicate will address. The D1 row is the only place a
 * not-yet-created payout has an id, exactly like a payment's.
 */
const claimIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string,
  hash: string
): Effect.Effect<PayoutIdempotencyRow, never, IdGenerator> =>
  Effect.gen(function* () {
    const ids = yield* IdGenerator
    const reservation: PayoutIdempotencyRow = {
      merchant_id: merchantId,
      key,
      request_hash: hash,
      payout_id: yield* ids.payoutId(),
      status_code: payoutReservedStatusCode,
      response_json: "",
      created_at: yield* nowIso
    }
    if (yield* reservePayoutIdempotency(db, reservation)) {
      return reservation
    }
    const held = yield* findPayoutIdempotency(db, merchantId, key)
    if (held === undefined) {
      return yield* Effect.die(new Error(`payout idempotency key ${key} is missing after a lost reservation`))
    }
    return held
  })

export const PayoutsLive = HttpApiBuilder.group(ZepayApi, "payouts", (handlers) =>
  handlers
    .handle("create", ({ headers, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const keyMode = yield* CurrentKeyMode
          const body = JSON.stringify(Schema.encodeSync(PayoutCreateRequest)(payload))
          const key = headers["Idempotency-Key"]
          const hash = yield* requestHash(`create_payout:${body}`)

          const seen = yield* findPayoutIdempotency(env.DB, merchantId, key)
          if (seen !== undefined && seen.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          if (seen !== undefined && seen.status_code !== payoutReservedStatusCode) {
            return yield* storedPayout(seen)
          }
          yield* requireConfirmation
          const row = seen ?? (yield* claimIdempotency(env.DB, merchantId, key, hash))
          if (row.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          const result = yield* sendPayout(env, decodePayoutId(row.payout_id), {
            _tag: "create",
            payoutId: row.payout_id,
            merchantId,
            request: body,
            keyMode,
            idempotencyKey: key,
            requestHash: hash,
            now: yield* nowIso
          })
          const payout = yield* payoutOf(result)
          yield* completePayoutIdempotency(env.DB, merchantId, key, result.status, result.body)
          tellSecurity(env, {
            what: "payout_created",
            severity: "info",
            body: `A seller sent money to a wallet in ${keyMode}`,
            merchantId,
            alert: keyMode === "live",
            attributes: {
              "zepay.payout_id": payout.id,
              "zepay.mode": keyMode,
              "zepay.amount_minor": Number(payout.amount.amount),
              "zepay.currency": payout.amount.currency
            }
          })
          return payout
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const payout = yield* payoutOf(
            yield* sendPayout(env, decodePayoutId(params.id), { _tag: "get", payoutId: params.id })
          )
          const row = yield* payoutRowOf(env.DB, merchantId, payout.id)
          return payout.merchantId === merchantId && (row === undefined || row.key_mode === (yield* CurrentKeyMode))
            ? payout
            : yield* Effect.fail(new PayoutNotFound({ payoutId: payout.id }))
        })
      )
    )
    .handle("list", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listPayouts(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            limit,
            cursor: query.cursor,
            q: query.q,
            state: query.state,
            status: query.status,
            currency: query.currency,
            network: query.network,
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
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const counts = yield* countPayouts(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            q: query.q,
            currency: query.currency,
            network: query.network,
            createdAfter:
              query.createdAfter === undefined ? undefined : encodeTimestamp(query.createdAfter),
            createdBefore:
              query.createdBefore === undefined ? undefined : encodeTimestamp(query.createdBefore)
          })
          return {
            all: counts?.all_count ?? 0,
            pending: counts?.pending ?? 0,
            processing: counts?.processing ?? 0,
            succeeded: counts?.succeeded ?? 0,
            failed: counts?.failed ?? 0
          }
        })
      )
    )
)
