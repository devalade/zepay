import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import type { HttpClient } from "effect/http"
import { ConnectorAccountId, ConnectorInvalidRequest, PayoutId, makeMoney } from "@zepay/domain"
import type { ConnectorError, Money, Recipient } from "@zepay/domain"
import { feexpay, pawapay } from "../src/index.ts"
import type { ConnectorShape } from "../src/Connector.ts"
import type {
  PayoutRequest,
  PayoutResult,
  PayoutSyncRequest,
  PayoutSyncResult
} from "../src/protocol.ts"
import { makeSimulatorConnector, simulatorDefaults } from "../src/simulator/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockRoute, RecordedRequest } from "../src/testkit/http.ts"

const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const payoutId = Schema.decodeSync(PayoutId)("po_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")

const recipient: Recipient = {
  name: "Awa Kone",
  phoneNumber: "+229 97 00 00 00",
  network: "mtn",
  country: "BJ"
}

const request = (amount: bigint = 1500n, overrides: Partial<PayoutRequest> = {}): PayoutRequest => ({
  payoutId,
  connectorAccountId,
  amount: xof(amount),
  recipient,
  idempotencyKey: "payout-request-1",
  reason: "Supplier settlement",
  ...overrides
})

const syncRequest = (overrides: Partial<PayoutSyncRequest> = {}): PayoutSyncRequest => ({
  ...request(),
  ...overrides
})

const pawapayConnector = (): ConnectorShape => pawapay.makePawapayConnector({ apiToken: "pp_test" })

const feexpayConnector = (): ConnectorShape =>
  feexpay.makeFeexpayConnector({
    apiKey: "test_key",
    shopId: "shop_1",
    webhookSecret: "fxp_whsec_test"
  })

const simulatorConnector = (): Effect.Effect<ConnectorShape> =>
  makeSimulatorConnector({ ...simulatorDefaults, payoutSettleMs: 0 })

const PawapayPayoutBody = Schema.Struct({
  payoutId: Schema.String,
  amount: Schema.String,
  currency: Schema.String,
  recipient: Schema.Struct({
    type: Schema.String,
    accountDetails: Schema.Struct({ phoneNumber: Schema.String, provider: Schema.String })
  })
})

type PawapayPayoutBody = typeof PawapayPayoutBody.Type

const FeexpayPayoutBody = Schema.Struct({
  amount: Schema.Number,
  motif: Schema.String,
  network: Schema.optionalKey(Schema.String)
})

type FeexpayPayoutBody = typeof FeexpayPayoutBody.Type

const bodyOf = <S extends Schema.Top & { readonly DecodingServices: never }>(
  received: ReadonlyArray<RecordedRequest>,
  index: number,
  schema: S
): S["Type"] => {
  const entry = received[index]
  if (entry === undefined) {
    throw new Error(`expected request ${index}, saw ${received.length}`)
  }
  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(entry.body)
}

const sendPayoutRequest = (
  connector: ConnectorShape,
  request: PayoutRequest
): Effect.Effect<PayoutResult, ConnectorError, HttpClient.HttpClient> => {
  const send = connector.payout
  return send === undefined
    ? Effect.fail(new ConnectorInvalidRequest({ field: "payout" }))
    : send(request)
}

const syncPayoutRequest = (
  connector: ConnectorShape,
  request: PayoutSyncRequest
): Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient> => {
  const sync = connector.syncPayout
  return sync === undefined
    ? Effect.fail(new ConnectorInvalidRequest({ field: "payout" }))
    : sync(request)
}

const headerOf = (received: ReadonlyArray<RecordedRequest>, index: number, name: string): string | undefined => {
  const entry = received[index]
  if (entry === undefined) {
    throw new Error(`expected request ${index}, saw ${received.length}`)
  }
  return entry.headers[name]
}

type Run = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>,
  connector: ConnectorShape
) => Effect.Effect<{ result: A; received: ReadonlyArray<RecordedRequest> }, E>

const run: Run = (routes, use, built) =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const result = yield* use(built).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    return { result, received }
  })

const accepted = JSON.stringify({ payoutId: "uuid", status: "ACCEPTED" })
const rejectedOutOfFunds = JSON.stringify({
  payoutId: "uuid",
  status: "REJECTED",
  failureReason: { failureCode: "PAWAPAY_WALLET_OUT_OF_FUNDS", failureMessage: "No balance" }
})

describe("pawaPay payouts", () => {
  it("sends a payout with the provider code and a UUID payout id", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        [
          {
            method: "POST",
            url: "https://api.pawapay.io/v2/payouts",
            responses: [{ body: accepted }]
          }
        ],
        (connector) => sendPayoutRequest(connector, request()),
        pawapayConnector()
      )
      expect(sent.result._tag).toBe("accepted")
      const body = bodyOf(sent.received, 0, PawapayPayoutBody)
      expect(body.amount).toBe("1500")
      expect(body.currency).toBe("XOF")
      expect(body.payoutId).toMatch(/^[0-9a-f-]{36}$/)
      expect(body.recipient.accountDetails).toEqual({
        phoneNumber: "22997000000",
        provider: "MTN_MOMO_BEN"
      })
    }))

  it("maps an out-of-funds rejection to its public code", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        [
          {
            method: "POST",
            url: "https://api.pawapay.io/v2/payouts",
            responses: [{ body: rejectedOutOfFunds }]
          }
        ],
        (connector) => sendPayoutRequest(connector, request()),
        pawapayConnector()
      )
      expect(sent.result).toMatchObject({
        _tag: "rejected",
        code: "insufficient_provider_balance",
        rawCode: "PAWAPAY_WALLET_OUT_OF_FUNDS"
      })
    }))

  it("reads a completed payout as succeeded", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        [
          {
            method: "GET",
            url: /\/v2\/payouts\/[^/]+$/,
            responses: [
              {
                body: JSON.stringify({
                  status: "FOUND",
                  data: { status: "COMPLETED", amount: "1500", currency: "XOF" }
                })
              }
            ]
          }
        ],
        (connector) =>
          syncPayoutRequest(connector, syncRequest()),
        pawapayConnector()
      )
      expect(sent.result).toMatchObject({ _tag: "succeeded", amount: xof(1500n) })
    }))

  it("reads a failed payout with its recipient code", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        [
          {
            method: "GET",
            url: /\/v2\/payouts\/[^/]+$/,
            responses: [
              {
                body: JSON.stringify({
                  status: "FOUND",
                  data: {
                    status: "FAILED",
                    failureReason: { failureCode: "RECIPIENT_NOT_FOUND", failureMessage: "No wallet" }
                  }
                })
              }
            ]
          }
        ],
        (connector) =>
          syncPayoutRequest(connector, syncRequest()),
        pawapayConnector()
      )
      expect(sent.result).toMatchObject({ _tag: "failed", code: "recipient_not_found" })
    }))

  it("reads the status after a 500 instead of failing the payout", () =>
    Effect.gen(function*() {
      const sent = yield* Effect.result(
        run(
          [
            {
              method: "POST",
              url: "https://api.pawapay.io/v2/payouts",
              responses: [{ status: 500, body: "upstream" }]
            },
            {
              method: "GET",
              url: /\/v2\/payouts\/[^/]+$/,
              responses: [
                {
                  body: JSON.stringify({
                    status: "FOUND",
                    data: { status: "PROCESSING", amount: "1500", currency: "XOF" }
                  })
                }
              ]
            }
          ],
          (connector) => sendPayoutRequest(connector, request()),
          pawapayConnector()
        )
      )
      expect(sent._tag).toBe("Success")
      if (sent._tag === "Success") {
        expect(sent.success.result._tag).toBe("accepted")
      }
    }))
})

const feexpayPending = JSON.stringify({ reference: "fxp_ref_1", status: "PENDING", message: "" })
const feexpaySucceeded = JSON.stringify({ reference: "fxp_ref_1", status: "SUCCESSFUL", amount: 1500 })
const feexpayFailed = JSON.stringify({
  reference: "fxp_ref_1",
  status: "FAILED",
  reason: "PAYER_NOT_FOUND",
  message: "No wallet"
})

const feexpayRoutes = (statusBody: string): ReadonlyArray<MockRoute> => [
  {
    method: "POST",
    url: "https://api-v2.feexpay.me/api/payouts/public/transfer/global",
    responses: [{ body: feexpayPending }]
  },
  {
    method: "GET",
    url: /\/api\/payouts\/status\/public\/[^/]+$/,
    responses: [{ body: statusBody }]
  }
]

describe("FeexPay payouts", () => {
  it("sends the Benin body with a network name and an idempotency key, then reads the status", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        feexpayRoutes(feexpayPending),
        (connector) => sendPayoutRequest(connector, request()),
        feexpayConnector()
      )
      expect(sent.result._tag).toBe("accepted")
      const body = bodyOf(sent.received, 0, FeexpayPayoutBody)
      expect(body.network).toBe("MTN")
      expect(body.amount).toBe(1500)
      expect(body.motif).toBe("Supplier settlement")
      expect(headerOf(sent.received, 0, "idempotency-key")).toMatch(/^[0-9a-f-]{36}$/)
      expect(sent.received[1]?.url).toContain("/api/payouts/status/public/fxp_ref_1")
    }))

  it("reports a successful status as succeeded", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        feexpayRoutes(feexpaySucceeded),
        (connector) => sendPayoutRequest(connector, request()),
        feexpayConnector()
      )
      expect(sent.result).toMatchObject({ _tag: "succeeded", amount: xof(1500n) })
    }))

  it("maps a failed status reason to the recipient code", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        feexpayRoutes(feexpayFailed),
        (connector) => sendPayoutRequest(connector, request()),
        feexpayConnector()
      )
      expect(sent.result).toMatchObject({ _tag: "failed", code: "recipient_not_found" })
    }))

  it("uses the channel path for a corridor with its own endpoint", () =>
    Effect.gen(function*() {
      const sent = yield* run(
        [
          {
            method: "POST",
            url: "https://api-v2.feexpay.me/api/payouts/public/mtn_ci",
            responses: [{ body: feexpayPending }]
          },
          {
            method: "GET",
            url: /\/api\/payouts\/status\/public\/[^/]+$/,
            responses: [{ body: feexpayPending }]
          }
        ],
        (connector) =>
          sendPayoutRequest(
            connector,
            request(1500n, {
              recipient: { ...recipient, country: "CI" }
            })
          ),
        feexpayConnector()
      )
      expect(sent.result._tag).toBe("accepted")
      expect(bodyOf(sent.received, 0, FeexpayPayoutBody).network).toBeUndefined()
    }))
})

describe("simulator payouts", () => {
  it("rejects a wallet it does not know", () =>
    Effect.gen(function*() {
      const connector = yield* simulatorConnector()
      const sent = yield* run([], (built) => sendPayoutRequest(built, request(2n)), connector)
      expect(sent.result).toMatchObject({ _tag: "rejected", code: "recipient_not_found" })
    }))

  it("rejects when the provider balance is too low", () =>
    Effect.gen(function*() {
      const connector = yield* simulatorConnector()
      const sent = yield* run([], (built) => sendPayoutRequest(built, request(3n)), connector)
      expect(sent.result).toMatchObject({ _tag: "rejected", code: "insufficient_provider_balance" })
    }))

  it("times out after accepting, and sync settles it without a resend", () =>
    Effect.gen(function*() {
      const connector = yield* simulatorConnector()
      const failed = yield* Effect.result(
        run([], (built) => sendPayoutRequest(built, request(408n)), connector)
      )
      expect(failed._tag).toBe("Failure")
      if (failed._tag === "Failure") {
        expect(failed.failure._tag).toBe("ConnectorTimeout")
      }
      const settled = yield* run(
        [],
        (built) => syncPayoutRequest(built, syncRequest({ ...request(408n) })),
        connector
      )
      expect(settled.result._tag).toBe("succeeded")
    }))

  it("accepts without settling, so a payout can wait in processing", () =>
    Effect.gen(function*() {
      const connector = yield* simulatorConnector()
      const sent = yield* run([], (built) => sendPayoutRequest(built, request(7n)), connector)
      expect(sent.result._tag).toBe("accepted")
    }))
})
