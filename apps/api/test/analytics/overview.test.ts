import { env } from "cloudflare:workers"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { AnalyticsOverview } from "@zepay/api-spec"
import { TokenCreateResponse } from "@zepay/api-spec"
import { TokenId } from "@zepay/domain"
import {
  addSimulator,
  cardPayment,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  patch,
  post,
  preferAccount,
  resetData,
  seed,
  seedMerchant
} from "../fixtures.ts"

const decode = Schema.decodeUnknownSync(AnalyticsOverview)
const decodeToken = Schema.decodeUnknownSync(TokenId)

const publishedKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const createdAt = "2026-01-01T00:00:00.000Z"

const seedPublishableKey = async (): Promise<void> => {
  const hash = await hashOf(publishedKey)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, 'publishable', ?, ?, 'active', ?)`
  )
    .bind(`key_${hash.slice(0, 24)}`, merchantId, hash, publishedKey.slice(0, 12), createdAt)
    .run()
}

const overviewOf = async (query = ""): Promise<AnalyticsOverview> => {
  const response = await get(`/v1/analytics/overview${query}`)
  expect(response.status).toBe(200)
  return decode(await response.json())
}

const pay = async (amount: string, key?: string): Promise<string> => {
  const response = await post("/v1/payments", cardPayment(amount), key)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await response.json()).id
}

const move = async (id: string, at: string): Promise<void> => {
  await env.DB.prepare("UPDATE payments SET created_at = ? WHERE id = ?").bind(at, id).run()
}

const ngn = (amount: bigint) => ({ currency: "NGN", amount })

describe("analytics overview", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("counts authorized payments, volume per currency, connectors and error classes", async () => {
    const first = await addSimulator()
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)
    // Magic amount: the simulator declines anything ending in 0002.
    const declined = await post("/v1/payments", cardPayment("10002"))
    expect(declined.status).toBe(402)

    const second = await addSimulator()
    await preferAccount(second.id, { amountBand: "under_1e3" })
    const held = await post("/v1/payments", { ...cardPayment("700"), captureMode: "manual" })
    expect(held.status).toBe(201)

    const overview = await overviewOf()

    expect(overview.payments).toBe(3)
    expect(overview.authorized).toBe(2)
    expect(overview.authorizationRate).toBeCloseTo(2 / 3, 10)
    // The declined 10002 is not volume; only money that authorized counts.
    expect(overview.volume).toEqual([{ currency: "NGN", amount: 5700n }])
    expect(overview.byConnector).toEqual([
      {
        connectorAccountId: first.id,
        payments: 2,
        authorizationRate: 0.5,
        approvals: 1,
        currency: "NGN",
        fees: { currency: "NGN", amount: 0n },
        costPerApproval: { currency: "NGN", amount: 0n },
        effectiveRateBps: 0,
        estimatedShare: 0
      },
      {
        connectorAccountId: second.id,
        payments: 1,
        authorizationRate: 1,
        approvals: 1,
        currency: "NGN",
        fees: { currency: "NGN", amount: 0n },
        costPerApproval: { currency: "NGN", amount: 0n },
        effectiveRateBps: 0,
        estimatedShare: 0
      }
    ])
    expect(overview.byErrorClass).toEqual([{ code: "payment_declined", count: 1 }])
  })

  it("reports fees, cost per approval and the effective rate from the fee schedule", async () => {
    const account = await addSimulator()
    const patched = await patch(`/v1/connector_accounts/${account.id}`, {
      feeSchedule: {
        basisPoints: 150,
        fixed: [{ currency: "NGN", amount: "100" }],
        cap: []
      }
    })
    expect(patched.status).toBe(200)
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)

    const overview = await overviewOf()
    expect(overview.byConnector).toEqual([
      {
        connectorAccountId: account.id,
        payments: 1,
        authorizationRate: 1,
        approvals: 1,
        currency: "NGN",
        fees: { currency: "NGN", amount: 175n },
        costPerApproval: { currency: "NGN", amount: 175n },
        effectiveRateBps: 350,
        estimatedShare: 1
      }
    ])
  })

  it("aggregates over the requested window only", async () => {
    await addSimulator()
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)

    const outside = await overviewOf("?from=2026-01-01T00:00:00.000Z&to=2026-01-02T00:00:00.000Z")
    expect(outside.payments).toBe(0)
    expect(outside.authorized).toBe(0)
    expect(outside.authorizationRate).toBe(0)
    expect(outside.volume).toEqual([])
    expect(outside.byConnector).toEqual([])
    expect(outside.byErrorClass).toEqual([])

    const inside = await overviewOf("?from=2026-01-01T00:00:00.000Z&to=2099-01-01T00:00:00.000Z")
    expect(inside.payments).toBe(1)
  })

  it("answers zeroes for a window that starts after it ends", async () => {
    await addSimulator()
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)
    const inverted = await overviewOf("?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z")
    expect(DateTime.formatIso(inverted.window.from)).toBe("2026-02-01T00:00:00.000Z")
    expect(inverted.payments).toBe(0)
    expect(inverted.authorized).toBe(0)
    expect(inverted.volume).toEqual([])
  })

  it("splits approval by network token only when both groups exist", async () => {
    await addSimulator()
    await seedPublishableKey()
    const tokenized = await post(
      "/v1/tokens",
      {
        card: {
          number: "4242424242424242",
          expMonth: 12,
          expYear: 2030,
          cvc: "864",
          holderName: "Ada Lovelace"
        }
      },
      publishedKey
    )
    expect(tokenized.status).toBe(201)
    const token = decodeToken(
      Schema.decodeUnknownSync(TokenCreateResponse)(await tokenized.json()).id
    )

    expect(
      (
        await post("/v1/payments", {
          amount: { currency: "NGN", amount: "5000" },
          paymentMethod: { _tag: "card", token },
          offSession: true,
          confirm: true
        })
      ).status
    ).toBe(201)
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)

    const overview = await overviewOf()
    expect(overview.byConnector).toHaveLength(1)
    expect(overview.byConnector[0]?.networkTokens).toEqual({
      withToken: { attempts: 1, authorizationRate: 1 },
      withoutToken: { attempts: 1, authorizationRate: 1 }
    })
  })

  it("splits the money taken by UTC day and by payment method", async () => {
    await addSimulator()
    const mobile = await pay("3000")
    await env.DB.prepare("UPDATE payments SET intent_json = json_set(intent_json, '$.paymentMethod', json(?)) WHERE id = ?")
      .bind(JSON.stringify({ _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348012345678" }), mobile)
      .run()
    await move(mobile, "2026-03-02T23:59:59.000Z")
    await move(await pay("5000"), "2026-03-02T00:00:00.000Z")
    await move(await pay("700"), "2026-03-01T12:00:00.000Z")
    const partly = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
      await (await post("/v1/payments", { ...cardPayment("900"), captureMode: "manual" })).json()
    ).id
    expect((await post(`/v1/payments/${partly}/capture`, { amount: { currency: "NGN", amount: "300" } })).status).toBe(200)
    await move(partly, "2026-03-01T13:00:00.000Z")
    // Held or declined: no money came in, so neither counts.
    expect((await post("/v1/payments", { ...cardPayment("4000"), captureMode: "manual" })).status).toBe(201)
    expect((await post("/v1/payments", cardPayment("10002"))).status).toBe(402)
    const otherKey = "sk_test_111111111111111111111111111111111111111111111111"
    await seedMerchant(otherMerchantId, otherKey)
    await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, otherKey)
    await move(await pay("9000", otherKey), "2026-03-02T12:00:00.000Z")

    const overview = await overviewOf("?from=2026-03-01T00:00:00.000Z&to=2099-01-01T00:00:00.000Z")

    expect(overview.byDay).toEqual([
      { day: "2026-03-01", volume: ngn(1000n), payments: 2 },
      { day: "2026-03-02", volume: ngn(8000n), payments: 2 }
    ])
    expect(overview.byMethod).toEqual([
      { method: "card", volume: ngn(6000n), payments: 3 },
      { method: "mtn", volume: ngn(3000n), payments: 1 }
    ])
  })

  it("scopes the totals to the calling merchant", async () => {
    const otherKey = "sk_test_111111111111111111111111111111111111111111111111"
    await seedMerchant(otherMerchantId, otherKey)
    const response = await post(
      "/v1/connector_accounts",
      { connector: "simulator", credentials: {} },
      otherKey
    )
    expect(response.status).toBe(201)
    const payment = await post("/v1/payments", cardPayment("5000"), otherKey)
    expect(payment.status).toBe(201)

    const mine = await overviewOf()
    expect(mine.payments).toBe(0)
    expect(mine.volume).toEqual([])

    const theirs = await get("/v1/analytics/overview", otherKey)
    expect(decode(await theirs.json()).payments).toBe(1)
  })
})
