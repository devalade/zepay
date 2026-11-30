import { it, expect } from "@effect/vitest"
import { DateTime, Option, Schema } from "effect"
import {
  AttemptId,
  ConnectorAccountId,
  ConnectorTimeout,
  EventId,
  MerchantId,
  NextAction,
  PaymentAttempt,
  PaymentEvent,
  PaymentFailedEvent,
  PaymentId,
  PaymentIntent,
  PaymentMethod,
  PaymentNotFound,
  PaymentState,
  Refund,
  RefundId,
  RoutingDecision,
  TokenId,
  mobileMoneyProviderFor,
  mobileMoneyProvidersFor,
  paymentStates
} from "../src/index.ts"
import type { CaptureMode } from "../src/index.ts"

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const attemptId = Schema.decodeSync(AttemptId)("att_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const merchantId = Schema.decodeSync(MerchantId)("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)(
  "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"
)
const tokenId = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const eventId = Schema.decodeSync(EventId)("evt_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const at = DateTime.makeUnsafe("2026-11-28T10:00:00.000Z")
const amount = { amount: 1050n, currency: "NGN" } as const

const roundTrip = <
  S extends Schema.Constraint & {
    readonly "DecodingServices": never
    readonly "EncodingServices": never
  }
>(
  schema: S,
  value: S["Type"]
): S["Type"] => {
  const json = JSON.stringify(Schema.encodeSync(schema)(value))
  return Schema.decodeSync(schema)(JSON.parse(json))
}

const card: PaymentMethod = { _tag: "card", token: tokenId }
const mobileMoney: PaymentMethod = {
  _tag: "mobile_money",
  provider: "mtn",
  phoneNumber: "+22900000000"
}
const bankTransfer: PaymentMethod = { _tag: "bank_transfer" }
const wallet: PaymentMethod = { _tag: "wallet_redirect", provider: "paypal" }

const routingDecision: RoutingDecision = {
  strategy: "bandit",
  ruleId: "ngn-mobile-money",
  reason: "highest sampled success rate within the success-rate band",
  candidates: [
    { connectorAccountId, score: 0.82, reason: "beta mean" },
    { connectorAccountId, score: 0.11, reason: "exploration floor" }
  ]
}

const attempt: PaymentAttempt = {
  id: attemptId,
  intentId: paymentId,
  connectorAccountId,
  result: "declined",
  routingDecision,
  nextAction: { _tag: "display_otp", message: "Enter the code sent to your phone" },
  error: new ConnectorTimeout({}),
  createdAt: at,
  updatedAt: at
}

const envelope = {
  eventId,
  intentId: paymentId,
  sequence: 1,
  occurredAt: at
}

const events: ReadonlyArray<PaymentEvent> = [
  {
    _tag: "payment_created",
    ...envelope,
    merchantId,
    amount,
    captureMode: "automatic",
    paymentMethod: card,
    description: "Order 1042",
    metadata: { orderId: "1042" }
  },
  { _tag: "payment_method_attached", ...envelope, paymentMethod: mobileMoney },
  { _tag: "payment_confirmed", ...envelope },
  {
    _tag: "fraud_checked",
    ...envelope,
    check: {
      score: 0,
      decision: "allow",
      reasons: [],
      source: "builtin",
      checkedAt: at
    }
  },
  {
    _tag: "action_required",
    ...envelope,
    nextAction: { _tag: "await_mobile_confirmation", message: "Approve on your phone" }
  },
  { _tag: "action_completed", ...envelope },
  { _tag: "attempt_recorded", ...envelope, attempt },
  { _tag: "payment_authorized", ...envelope, amount },
  { _tag: "payment_captured", ...envelope, amount },
  { _tag: "payment_failed", ...envelope, error: new ConnectorTimeout({}) },
  { _tag: "payment_canceled", ...envelope, reason: "merchant canceled" },
  {
    _tag: "refund_recorded",
    ...envelope,
    refund: {
      id: refundId,
      intentId: paymentId,
      amount,
      state: "pending",
      createdAt: at,
      updatedAt: at
    }
  }
]

it("round trips every payment method variant", () => {
  for (const method of [card, mobileMoney, bankTransfer, wallet]) {
    expect(roundTrip(PaymentMethod, method)).toEqual(method)
  }
})

it("round trips every next action variant", () => {
  const actions: ReadonlyArray<NextAction> = [
    { _tag: "redirect_to_url", url: "https://psp.example/3ds", returnUrl: "https://shop.example" },
    { _tag: "display_otp", message: "Enter the code" },
    { _tag: "await_mobile_confirmation", message: "Approve on your phone" }
  ]
  for (const action of actions) {
    expect(roundTrip(NextAction, action)).toEqual(action)
  }
})

it("round trips a routing decision and rejects an empty candidate list", () => {
  const decoded = roundTrip(RoutingDecision, routingDecision)
  expect(decoded.candidates).toHaveLength(2)
  expect(decoded.strategy).toBe("bandit")
  expect(
    Option.isNone(
      Schema.decodeUnknownOption(RoutingDecision)({
        strategy: "rule",
        reason: "none",
        candidates: []
      })
    )
  ).toBe(true)
})

it("round trips an attempt with its routing decision and connector error", () => {
  const decoded = roundTrip(PaymentAttempt, attempt)
  expect(decoded.error?._tag).toBe("ConnectorTimeout")
  expect(decoded.nextAction?._tag).toBe("display_otp")
  expect(decoded.routingDecision?.candidates).toHaveLength(2)
})

it("round trips a refund", () => {
  const refund: Refund = {
    id: refundId,
    intentId: paymentId,
    amount,
    state: "succeeded",
    reason: "customer request",
    createdAt: at,
    updatedAt: at
  }
  expect(roundTrip(Refund, refund)).toEqual(refund)
})

it("round trips an intent with its attempts and metadata", () => {
  const captureMode: CaptureMode = "manual"
  const intent: PaymentIntent = {
    id: paymentId,
    merchantId,
    amount,
    captureMode,
    state: "requires_capture",
    paymentMethod: card,
    attempts: [attempt],
    description: "Order 1042",
    metadata: { orderId: "1042" },
    createdAt: at,
    updatedAt: at
  }
  const decoded = roundTrip(PaymentIntent, intent)
  expect(decoded.amount.amount).toBe(1050n)
  expect(decoded.attempts[0]?.error?._tag).toBe("ConnectorTimeout")
  expect(decoded.metadata).toEqual({ orderId: "1042" })
})

it("round trips every payment event variant", () => {
  const tags = events.map((event) => event._tag)
  expect(new Set(tags).size).toBe(12)
  for (const event of events) {
    const decoded = roundTrip(PaymentEvent, event)
    expect(decoded._tag).toBe(event._tag)
    expect(decoded.sequence).toBe(1)
  }
})

it("keeps the payment state, capture mode and refund state closed", () => {
  for (const state of paymentStates) {
    expect(Schema.decodeUnknownSync(PaymentState)(state)).toBe(state)
  }
  expect(Option.isNone(Schema.decodeUnknownOption(PaymentState)("refunded"))).toBe(true)
  expect(Schema.decodeUnknownSync(PaymentState)("partially_captured")).toBe("partially_captured")
})

it("rejects a payment failure that is not in the closed error taxonomy", () => {
  expect(
    Option.isNone(
      Schema.decodeUnknownOption(PaymentFailedEvent)({
        ...envelope,
        _tag: "payment_failed",
        error: { _tag: "UnknownError" }
      })
    )
  ).toBe(true)
  const decoded = roundTrip(PaymentEvent, {
    _tag: "payment_failed",
    ...envelope,
    error: new PaymentNotFound({ paymentId })
  })
  expect(decoded._tag).toBe("payment_failed")
})

it("carries the amount as a decimal string on the wire", () => {
  const intent: PaymentIntent = {
    id: paymentId,
    merchantId,
    amount,
    captureMode: "automatic",
    state: "requires_confirmation",
    attempts: [],
    metadata: {},
    createdAt: at,
    updatedAt: at
  }
  const encoded = Schema.encodeSync(PaymentIntent)(intent)
  expect(encoded.amount).toEqual({ amount: "1050", currency: "NGN" })
})

it("offers only the mobile money networks that exist for the payment currency", () => {
  expect(mobileMoneyProvidersFor("XOF")).toEqual(["mtn", "moov", "orange", "wave", "celtiis", "togocom", "free"])
  expect(mobileMoneyProvidersFor("XAF")).toEqual(["mtn", "orange", "airtel"])
  expect(mobileMoneyProvidersFor("GHS")).toEqual(["mtn", "airtel"])
  expect(mobileMoneyProvidersFor("KES")).toEqual(["mpesa", "airtel"])
  expect(mobileMoneyProvidersFor("NGN")).toEqual(["mtn"])
  expect(mobileMoneyProvidersFor("RWF")).toEqual(["mtn", "airtel"])
  expect(mobileMoneyProvidersFor("UGX")).toEqual(["mtn", "airtel"])
  expect(mobileMoneyProvidersFor("ZMW")).toEqual(["mtn", "airtel"])
  expect(mobileMoneyProvidersFor("USD")).toEqual([])
})

it("keeps a valid network pick and falls back to the currency's first one", () => {
  expect(mobileMoneyProviderFor("XOF", "wave")).toBe("wave")
  expect(mobileMoneyProviderFor("KES", "mtn")).toBe("mpesa")
  expect(mobileMoneyProviderFor("USD", "mtn")).toBe("mtn")
})
