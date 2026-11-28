import { expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  ErrorTaxonomyResponse,
  IdempotentHeaders,
  PaymentCaptureRequest,
  PaymentCreateRequest,
  PaymentPage,
  RoutingConfig,
  taxonomyResponse
} from "@zepay/api-spec"
import { PaymentIntent, Refund } from "@zepay/domain"

const paymentBody = {
  id: "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  merchantId: "mer_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  amount: { currency: "NGN", amount: "1050" },
  captureMode: "automatic",
  state: "requires_capture",
  paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
  attempts: [],
  metadata: { order: "42" },
  createdAt: "2026-11-28T10:00:00.000Z",
  updatedAt: "2026-11-28T10:00:01.000Z"
}

it("decodes a payment body with integer minor units and encodes the amount back to a string", () => {
  const payment = Schema.decodeUnknownSync(PaymentIntent)(paymentBody)

  expect(payment.amount.amount).toBe(1050n)
  expect(payment.amount.currency).toBe("NGN")
  expect(payment.paymentMethod?._tag).toBe("card")

  const encoded = Schema.encodeSync(PaymentIntent)(payment)

  expect(encoded.amount.amount).toBe("1050")
  expect(encoded.id).toBe(paymentBody.id)
})

it("decodes a cursor page of payments", () => {
  const page = Schema.decodeUnknownSync(PaymentPage)({
    data: [paymentBody],
    hasMore: true,
    nextCursor: "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"
  })

  expect(page.data).toHaveLength(1)
  expect(page.hasMore).toBe(true)
  expect(page.nextCursor).toBe("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
})

it("decodes a payment create request with a mobile money method", () => {
  const request = Schema.decodeUnknownSync(PaymentCreateRequest)({
    amount: { currency: "XOF", amount: "5000" },
    confirm: true,
    paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+22990000000" },
    metadata: { cart: "c_1" }
  })

  expect(request.amount.amount).toBe(5000n)
  expect(request.confirm).toBe(true)
  expect(request.paymentMethod?._tag).toBe("mobile_money")
})

it("accepts a capture without an amount and a refund with one", () => {
  const capture = Schema.decodeUnknownSync(PaymentCaptureRequest)({})

  expect(capture.amount).toBeUndefined()

  const refund = Schema.decodeUnknownSync(Refund)({
    id: "ref_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    intentId: "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    amount: { currency: "NGN", amount: "100" },
    state: "pending",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z"
  })

  expect(refund.amount.amount).toBe(100n)
})

it("requires a non-empty idempotency key header", () => {
  const decoded = Schema.decodeUnknownSync(IdempotentHeaders)({ "Idempotency-Key": "idem_01" })

  expect(decoded["Idempotency-Key"]).toBe("idem_01")
  expect(Option.isNone(Schema.decodeUnknownOption(IdempotentHeaders)({ "Idempotency-Key": "" }))).toBe(true)
})

it("decodes the routing config with rules, split and bandit settings", () => {
  const config = Schema.decodeUnknownSync(RoutingConfig)({
    rules: [
      {
        id: "ngn-mobile-money",
        when: { currency: "NGN", method: "mobile_money" },
        then: ["ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"],
        enabled: true
      }
    ],
    volumeSplit: [{ connectorAccountId: "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV", weight: 100 }],
    bandit: { enabled: true, explorationFloor: 0.05, decay: 0.99 },
    maxAttempts: 3
  })

  expect(config.rules).toHaveLength(1)
  expect(config.bandit.explorationFloor).toBe(0.05)
})

it("serves the domain taxonomy through the errors endpoint schema", () => {
  const response = Schema.decodeUnknownSync(ErrorTaxonomyResponse)(taxonomyResponse)

  expect(response.errors).toHaveLength(19)
  expect(response.errors.map((entry) => entry.code)).toContain("payment_declined")
  expect(response.errors.map((entry) => entry.kind)).toContain("connector")
})
