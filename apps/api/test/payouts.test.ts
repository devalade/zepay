import { env } from "cloudflare:workers"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { Payout } from "@zepay/domain"
import type { Payout as PayoutType } from "@zepay/domain"
import {
  addSimulator,
  expectErrorBody,
  get,
  ledgerNet,
  post,
  postWithKey,
  preferAccount,
  put,
  resetData,
  seed
} from "./fixtures.ts"

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown
): S["Type"] => Schema.decodeUnknownSync(schema)(value)

const payoutRequest = (amount: string = "15000") => ({
  amount: { currency: "XOF", amount },
  recipient: {
    name: "Awa Kone",
    phoneNumber: "22997000000",
    network: "mtn",
    country: "BJ"
  },
  reason: "Supplier settlement"
})

const Page = Schema.Struct({
  data: Schema.Array(Payout),
  hasMore: Schema.Boolean,
  nextCursor: Schema.optionalKey(Schema.String)
})

const Counts = Schema.Struct({
  all: Schema.Int,
  pending: Schema.Int,
  processing: Schema.Int,
  succeeded: Schema.Int,
  failed: Schema.Int
})

const deliveriesOf = async (type: string): Promise<number> => {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM webhook_deliveries
     WHERE event_id IN (SELECT event_id FROM webhook_events WHERE type = ?)`
  )
    .bind(type)
    .first<{ total: number }>()
  return row?.total ?? 0
}

const payoutCount = async (): Promise<number> => {
  const row = await env.DB.prepare("SELECT COUNT(*) AS total FROM payouts").first<{ total: number }>()
  return row?.total ?? 0
}

const syncPayout = async (id: string): Promise<void> => {
  const stub = env.PAYOUT.get(env.PAYOUT.idFromName(id))
  await stub.execute(
    JSON.stringify({
      _tag: "sync",
      payoutId: id,
      idempotencyKey: `sync:${id}`,
      requestHash: "sync",
      now: new Date().toISOString()
    })
  )
}

const found = async (q: string): Promise<number> => {
  const { data } = decode(Page, await (await get(`/v1/payouts?q=${encodeURIComponent(q)}`)).json())
  const counted = await get(`/v1/payouts/counts?q=${encodeURIComponent(q)}`)
  expect(decode(Counts, await counted.json()).all).toBe(data.length)
  return data.length
}

describe("payouts", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("sends a payout, posts a balanced ledger and settles it", async () => {
    await addSimulator()
    const created = await post("/v1/payouts", payoutRequest())
    expect(created.status).toBe(201)
    const payout: PayoutType = decode(Payout, await created.json())

    expect(payout.state).toBe("succeeded")
    expect(payout.recipient.network).toBe("mtn")
    expect(payout.attempts).toHaveLength(1)
    expect(payout.attempts[0]?.result).toBe("succeeded")
    expect(payout.attempts[0]?.routingDecision?.strategy).toBe("only_eligible")

    // The accepted reservation nets to zero once the success posts; the payout
    // leaves the merchant's balance and lands in the payouts account.
    expect(await ledgerNet("payouts_pending")).toBe(0n)
    expect(await ledgerNet("payouts")).toBe(15_000n)
    expect(await ledgerNet("merchant_receivable")).toBe(-15_000n)

    const fetched = await get(`/v1/payouts/${payout.id}`)
    expect(fetched.status).toBe(200)
    expect(decode(Payout, await fetched.json()).id).toBe(payout.id)
  })

  it("replays an idempotency key, refuses a different body and emits one webhook", async () => {
    await addSimulator()
    const endpoint = await post("/v1/webhook_endpoints", {
      url: "https://merchant.test/payouts",
      events: ["payout.succeeded", "payout.failed"]
    })
    expect(endpoint.status).toBe(201)

    const key = crypto.randomUUID()
    const first = await postWithKey("/v1/payouts", payoutRequest(), key)
    expect(first.status).toBe(201)
    const firstBody = await first.text()

    const replay = await postWithKey("/v1/payouts", payoutRequest(), key)
    expect(replay.status).toBe(201)
    expect(await replay.text()).toBe(firstBody)
    expect(await payoutCount()).toBe(1)
    expect(await deliveriesOf("payout.succeeded")).toBe(1)

    const conflict = await postWithKey("/v1/payouts", payoutRequest("25000"), key)
    await expectErrorBody(conflict, {
      status: 409,
      type: "IdempotencyConflict",
      code: "idempotency_conflict",
      message: `The idempotency key ${key} was already used with a different request.`,
      retryable: false
    })
    expect(await payoutCount()).toBe(1)
  })

  it("fails over to the next account when the first refuses before accepting", async () => {
    const refusing = await addSimulator({ payoutRejection: "recipient_not_found" })
    const paying = await addSimulator()
    await preferAccount(refusing.id, {
      method: "mobile_money",
      network: "mtn",
      currency: "XOF",
      country: "BJ",
      amountBand: "1e4_to_1e5",
      direction: "payout"
    })

    const created = await post("/v1/payouts", payoutRequest())
    expect(created.status).toBe(201)
    const payout: PayoutType = decode(Payout, await created.json())

    expect(payout.state).toBe("succeeded")
    expect(payout.attempts).toHaveLength(2)
    const [first, second] = payout.attempts
    expect(first?.connectorAccountId).toBe(refusing.id)
    expect(first?.result).toBe("rejected")
    expect(first?.reason).toBe("recipient_not_found")
    expect(second?.connectorAccountId).toBe(paying.id)
    expect(second?.result).toBe("succeeded")
  })

  it("never retries a timeout elsewhere and lets sync settle the processing payout", async () => {
    const timingOut = await addSimulator({ payoutSettleMs: "0" })
    const other = await addSimulator()
    await preferAccount(timingOut.id, {
      method: "mobile_money",
      network: "mtn",
      currency: "XOF",
      country: "BJ",
      amountBand: "under_1e3",
      direction: "payout"
    })

    const created = await post("/v1/payouts", payoutRequest("408"))
    expect(created.status).toBe(201)
    const payout: PayoutType = decode(Payout, await created.json())
    expect(payout.state).toBe("processing")
    expect(payout.attempts).toHaveLength(1)
    expect(payout.attempts[0]?.result).toBe("accepted")
    expect(payout.attempts[0]?.connectorAccountId).toBe(timingOut.id)

    await syncPayout(payout.id)
    const after = decode(Payout, await (await get(`/v1/payouts/${payout.id}`)).json())
    expect(after.state).toBe("succeeded")
    expect(after.attempts).toHaveLength(1)
    expect(after.attempts[0]?.connectorAccountId).toBe(timingOut.id)
    expect(other.id).not.toBe(timingOut.id)

    // Seller-side reservation became a real payout exactly once.
    expect(await ledgerNet("payouts_pending")).toBe(0n)
    expect(await ledgerNet("payouts")).toBe(408n)
  })

  it("answers a refused recipient with the payout error code and records the failure", async () => {
    await addSimulator({ payoutRejection: "recipient_not_found" })
    const created = await post("/v1/payouts", payoutRequest())
    await expectErrorBody(created, {
      status: 422,
      type: "RecipientNotFound",
      code: "recipient_not_found",
      message: "The recipient's wallet was not found at the provider.",
      retryable: false
    })

    const counts = decode(Counts, await (await get("/v1/payouts/counts")).json())
    expect(counts.failed).toBe(1)

    const page = decode(Page, await (await get("/v1/payouts?state=failed")).json())
    expect(page.data).toHaveLength(1)
    expect(page.data[0]?.state).toBe("failed")
    expect(page.data[0]?.failureReason).toBe("recipient_not_found")
  })

  it("finds a payout by the recipient's phone, and answers a search too long to match", async () => {
    await addSimulator()
    expect((await post("/v1/payouts", payoutRequest())).status).toBe(201)

    expect(await found(payoutRequest().recipient.phoneNumber)).toBe(1)
    expect(await found("a-reference-far-longer-than-fifty-bytes-pasted-from-a-bank-statement")).toBe(0)
  })

  it("lists and counts payouts by state", async () => {
    await addSimulator()
    const succeeded = await post("/v1/payouts", payoutRequest())
    expect(succeeded.status).toBe(201)

    const rejecting = await addSimulator({ payoutRejection: "insufficient_provider_balance" })
    await preferAccount(rejecting.id, {
      method: "mobile_money",
      network: "mtn",
      currency: "XOF",
      country: "BJ",
      amountBand: "1e3_to_1e4",
      direction: "payout"
    })
    const routing = await put("/v1/routing", { maxAttempts: 1 })
    expect(routing.status).toBe(200)
    const failed = await post("/v1/payouts", payoutRequest("8000"))
    await expectErrorBody(failed, {
      status: 402,
      type: "InsufficientProviderBalance",
      code: "insufficient_provider_balance",
      message: "The provider account does not have enough balance for this payout.",
      retryable: false
    })

    const counts = decode(Counts, await (await get("/v1/payouts/counts")).json())
    expect(counts).toMatchObject({ all: 2, succeeded: 1, failed: 1, processing: 0, pending: 0 })

    const page = decode(Page, await (await get("/v1/payouts?limit=1")).json())
    expect(page.data).toHaveLength(1)
    expect(page.hasMore).toBe(true)

    const second = decode(
      Page,
      await (await get(`/v1/payouts?limit=1&cursor=${page.nextCursor ?? ""}`)).json()
    )
    expect(second.data).toHaveLength(1)
    expect(second.data[0]?.id).not.toBe(page.data[0]?.id)
  })
})
