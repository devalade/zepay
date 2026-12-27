import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  CurrencyCode,
  MobileMoneyProvider,
  Money,
  Payout,
  PayoutId,
  PayoutState,
  Recipient,
  Timestamp
} from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { ConfirmationRequiredError, payoutMutationErrors, payoutReadErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

export const PayoutCreateRequest = Schema.Struct({
  amount: Money,
  recipient: Recipient,
  reason: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(140))))
})

export type PayoutCreateRequest = typeof PayoutCreateRequest.Type

export const PayoutListQuery = Schema.Struct({
  ...cursorFields,
  q: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(PayoutState),
  status: Schema.optionalKey(Schema.Literals(["open", "done"])),
  currency: Schema.optionalKey(CurrencyCode),
  network: Schema.optionalKey(MobileMoneyProvider),
  createdAfter: Schema.optionalKey(Timestamp),
  createdBefore: Schema.optionalKey(Timestamp)
})

export type PayoutListQuery = typeof PayoutListQuery.Type

export const PayoutCountsQuery = Schema.Struct({
  q: Schema.optionalKey(Schema.String),
  currency: Schema.optionalKey(CurrencyCode),
  network: Schema.optionalKey(MobileMoneyProvider),
  createdAfter: Schema.optionalKey(Timestamp),
  createdBefore: Schema.optionalKey(Timestamp)
})

export type PayoutCountsQuery = typeof PayoutCountsQuery.Type

export const PayoutCounts = Schema.Struct({
  all: Schema.Int,
  pending: Schema.Int,
  processing: Schema.Int,
  succeeded: Schema.Int,
  failed: Schema.Int
})

export type PayoutCounts = typeof PayoutCounts.Type

export const PayoutPage = pageOf(Payout)

export type PayoutPage = typeof PayoutPage.Type

export const PayoutParams = Schema.Struct({ id: PayoutId })

export const PayoutsGroup = HttpApiGroup.make("payouts")
  .add(
    HttpApiEndpoint.post("create", "/payouts", {
      headers: IdempotentHeaders,
      payload: PayoutCreateRequest.pipe(HttpApiSchema.asJson()),
      success: Payout.pipe(HttpApiSchema.status(201)),
      error: [ConfirmationRequiredError, ...payoutMutationErrors]
    }),
    HttpApiEndpoint.get("get", "/payouts/:id", {
      params: PayoutParams,
      success: Payout,
      error: payoutReadErrors
    }),
    HttpApiEndpoint.get("list", "/payouts", {
      query: PayoutListQuery,
      success: PayoutPage,
      error: writeErrors
    }),
    HttpApiEndpoint.get("counts", "/payouts/counts", {
      query: PayoutCountsQuery,
      success: PayoutCounts,
      error: writeErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
