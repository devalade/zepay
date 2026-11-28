import { it, expect } from "@effect/vitest"
import { Option, Schema } from "effect"
import type { Effect } from "effect"
import type { HttpClient } from "effect/http"
import { ConnectorDeclined, makeMoney, TokenId } from "@zepay/domain"
import type { ConnectorError, PaymentMethod } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { AuthorizeResult, connectorReference, paymentMethodKinds, RefundSyncStatus, SyncResult } from "../src/protocol.ts"
import type { PaymentMethodKind } from "../src/protocol.ts"

type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

type MethodName =
  | "authorize"
  | "capture"
  | "void"
  | "refund"
  | "sync"
  | "syncRefund"
  | "verifyWebhook"
  | "parseWebhook"

type ErrorChannelOf<Name extends MethodName> = Equals<Effect.Error<ReturnType<ConnectorShape[Name]>>, ConnectorError>

type TransportOf<Name extends MethodName> = Equals<
  Effect.Services<ReturnType<ConnectorShape[Name]>>,
  HttpClient.HttpClient
>

const errorChannels = {
  authorize: true,
  capture: true,
  void: true,
  refund: true,
  sync: true,
  syncRefund: true,
  verifyWebhook: true,
  parseWebhook: true
} satisfies { readonly [Name in MethodName]: ErrorChannelOf<Name> }

const transports = {
  authorize: true,
  capture: true,
  void: true,
  refund: true,
  sync: true,
  syncRefund: true,
  verifyWebhook: true,
  parseWebhook: true
} satisfies { readonly [Name in MethodName]: TransportOf<Name> }

const unhandled = (value: never): never => value

const kindOf = (method: PaymentMethod): PaymentMethodKind => {
  switch (method._tag) {
    case "card":
      return "card"
    case "mobile_money":
      return "mobile_money"
    case "bank_transfer":
      return "bank_transfer"
    case "wallet_redirect":
      return "wallet_redirect"
    default:
      return unhandled(method)
  }
}

const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")

it("keeps ConnectorError as the only error channel of every method", () => {
  expect(Object.values(errorChannels).every(Boolean)).toBe(true)
})

it("requires HttpClient from every method", () => {
  expect(Object.values(transports).every(Boolean)).toBe(true)
})

it("lists every payment method the domain models", () => {
  const kinds = [
    kindOf({ _tag: "card", token }),
    kindOf({ _tag: "mobile_money", provider: "mtn", phoneNumber: "+22900000000" }),
    kindOf({ _tag: "bank_transfer" }),
    kindOf({ _tag: "wallet_redirect", provider: "wave" })
  ]
  expect(kinds).toEqual([...paymentMethodKinds])
})

it("round-trips a sync result through its JSON form", () => {
  const result: SyncResult = {
    reference: Schema.decodeSync(Schema.String.pipe(Schema.brand("ConnectorReference")))("sim_pay"),
    status: {
      _tag: "partially_captured",
      authorizedAmount: makeMoney(1000n, "NGN"),
      capturedAmount: makeMoney(400n, "NGN"),
      rawStatus: "partially_captured"
    }
  }
  const encoded = Schema.encodeSync(SyncResult)(result)
  expect(encoded.reference).toBe("sim_pay")
  expect(encoded.status._tag).toBe("partially_captured")
  const decoded = Schema.decodeSync(SyncResult)(encoded)
  expect(decoded.status._tag).toBe("partially_captured")
  if (decoded.status._tag === "partially_captured") {
    expect(decoded.status.capturedAmount.amount).toBe(400n)
  }
})

it("round-trips an authorization that reports its capture", () => {
  const result: AuthorizeResult = {
    _tag: "authorized",
    reference: connectorReference("pi_fake"),
    amount: makeMoney(1000n, "NGN"),
    rawStatus: "succeeded",
    captured: true
  }
  const encoded = Schema.encodeSync(AuthorizeResult)(result)
  expect(encoded._tag).toBe("authorized")
  if (encoded._tag === "authorized") {
    expect(encoded.captured).toBe(true)
    expect("pending" in encoded).toBe(false)
  }
  const decoded = Schema.decodeSync(AuthorizeResult)(encoded)
  expect(decoded._tag).toBe("authorized")
  if (decoded._tag === "authorized") {
    expect(decoded.captured).toBe(true)
    expect(decoded.amount.amount).toBe(1000n)
  }
})

it("refuses a false captured flag", () => {
  const decoded = Schema.decodeUnknownOption(AuthorizeResult)({
    _tag: "authorized",
    reference: "pi_fake",
    amount: makeMoney(1000n, "NGN"),
    rawStatus: "succeeded",
    captured: false
  })
  expect(Option.isNone(decoded)).toBe(true)
})

it("round-trips a declined refund verdict through its JSON form", () => {
  const result: RefundSyncStatus = {
    _tag: "failed",
    error: new ConnectorDeclined({
      declineCode: "do_not_honor",
      rawCode: "do_not_honor",
      rawMessage: "refund declined"
    }),
    rawStatus: "failed"
  }
  const encoded = Schema.encodeSync(RefundSyncStatus)(result)
  expect(encoded._tag).toBe("failed")
  const decoded = Schema.decodeSync(RefundSyncStatus)(encoded)
  expect(decoded._tag).toBe("failed")
  if (decoded._tag === "failed") {
    expect(decoded.error._tag).toBe("ConnectorDeclined")
  }
})
