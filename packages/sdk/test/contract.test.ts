import { Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { internalErrorCode, webhookEventNames } from "@zepay/api-spec"
import type { WebhookEventName as ApiEventName } from "@zepay/api-spec"
import { PaymentIntent, Payout, Price, Product, Refund, Subscription, errorTaxonomy } from "@zepay/domain"
import type { PublicCode } from "@zepay/domain"
import { apiErrorCodes } from "../src/error.ts"
import type { WebhookEventName, ZepayErrorCode } from "../src/public.ts"
import { eventNames } from "../src/webhooks.ts"
import { paymentBody, payoutBody, priceBody, productBody, refundBody, subscriptionBody } from "./support.ts"

it("lists every code the API can answer, and no other", () => {
  expect([...apiErrorCodes].sort()).toEqual([...new Set(errorTaxonomy.map((entry) => entry.code)), internalErrorCode].sort())
  expectTypeOf<PublicCode>().toExtend<ZepayErrorCode>()
})

it("lists every event the API sends, and no other", () => {
  expect([...eventNames].sort()).toEqual([...webhookEventNames].sort())
  expectTypeOf<WebhookEventName>().toEqualTypeOf<ApiEventName>()
})

it("is tested against records the API really gives", () => {
  expect(Schema.decodeUnknownSync(PaymentIntent)(paymentBody).id).toBe(paymentBody.id)
  Schema.decodeUnknownSync(Refund)(refundBody)
  Schema.decodeUnknownSync(Price)(priceBody)
  Schema.decodeUnknownSync(Product)(productBody)
  Schema.decodeUnknownSync(Subscription)(subscriptionBody)
  Schema.decodeUnknownSync(Payout)(payoutBody)
})
