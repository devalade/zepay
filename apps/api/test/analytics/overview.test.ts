import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { AnalyticsOverview } from "@zepay/api-spec"
import {
  addSimulator,
  cardPayment,
  get,
  otherMerchantId,
  patch,
  post,
  put,
  resetData,
  seed,
  seedMerchant
} from "../fixtures.ts"

const decode = Schema.decodeUnknownSync(AnalyticsOverview)

const overviewOf = async (query = ""): Promise<AnalyticsOverview> => {
  const response = await get(`/v1/analytics/overview${query}`)
  expect(response.status).toBe(200)
  return decode(await response.json())
}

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
    const routed = await put("/v1/routing", {
      rules: [{ id: "to-second", when: { currency: "NGN" }, accounts: [second.id] }],
      bandit: { explorationFloor: 0, decay: 1 },
      maxAttempts: 2
    })
    expect(routed.status).toBe(200)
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
