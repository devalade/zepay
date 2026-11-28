import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { Money, PaymentId, Refund, RefundId } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { paymentMutationErrors, paymentReadErrors } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const RefundCreateRequest = Schema.Struct({
  paymentId: PaymentId,
  amount: Schema.optionalKey(Money),
  reason: Schema.optionalKey(Schema.String)
})

export type RefundCreateRequest = typeof RefundCreateRequest.Type

export const RefundParams = Schema.Struct({ id: RefundId })

export const RefundsGroup = HttpApiGroup.make("refunds")
  .add(
    HttpApiEndpoint.post("create", "/refunds", {
      headers: IdempotentHeaders,
      payload: RefundCreateRequest.pipe(HttpApiSchema.asJson()),
      success: Refund.pipe(HttpApiSchema.status(201)),
      error: paymentMutationErrors
    }),
    HttpApiEndpoint.get("get", "/refunds/:id", {
      params: RefundParams,
      success: Refund,
      error: paymentReadErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
