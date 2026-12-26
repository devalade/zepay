import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { CheckoutSessionView, PublicCheckout, TokenCreateResponse } from "@zepay/api-spec"
import { PaymentIntent, Price, Product } from "@zepay/domain"
import { sweepFraudCounts } from "../src/fraud/sweep.ts"
import { cardFingerprintOf } from "../src/vault/keys.ts"
import {
  addSimulator,
  apiKey,
  expectErrorCode,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  post,
  put,
  resetData,
  seed
} from "./fixtures.ts"

const origin = "https://api.zepay.test"
const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"

// Each of these passes the card number check.
const cards = [
  "4242424242424242", "4000056655665556", "5555555555554444", "2223003122003222", "5200828282828210",
  "5105105105105100", "378282246310005", "371449635398431", "6011111111111117", "6011000990139424", "4111111111111111"
] as const

const decodePayment = Schema.decodeUnknownSync(PaymentIntent)
const decodePayments = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Array(PaymentIntent) }))

interface Shop {
  readonly product: string
  readonly price: string
  readonly key: string
}

/** A seller's product, sold in live or in test, by a provider that answers as `answer` says. */
const shop = async (mode: "test" | "live", answer: Record<string, string> = {}): Promise<Shop> => {
  await addSimulator(answer)
  if (mode === "live") {
    // The API refuses the simulator in live, so its row is moved there.
    await env.DB.prepare("UPDATE connector_accounts SET mode = 'live'").run()
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES ('key_live', ?, 'secret', 'live', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind(merchantId, await hashOf(liveKey), liveKey.slice(0, 12))
      .run()
  }
  const key = mode === "live" ? liveKey : apiKey
  const product = Schema.decodeUnknownSync(Product)(await (await post("/v1/products", { name: "Wax print" }, key)).json())
  const price = Schema.decodeUnknownSync(Price)(
    await (
      await post(
        `/v1/products/${product.id}/prices`,
        { type: "one_time", currencyPrices: [{ currency: "NGN", amount: "800000" }] },
        key
      )
    ).json()
  )
  return { product: product.id, price: price.id, key }
}

interface Shopper {
  readonly address?: string
  readonly country?: string
}

const send = (path: string, body: unknown, { address, country }: Shopper = {}): Promise<Response> =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
      ...(address === undefined ? undefined : { "cf-connecting-ip": address })
    },
    body: JSON.stringify(body),
    ...(country === undefined ? undefined : { cf: { country } })
  })

const open = async ({ product, price }: Shop): Promise<string> => {
  const started = await send(`/v1/public/products/${product}/pay`, {
    priceId: price,
    currency: "NGN",
    email: `${crypto.randomUUID()}@example.test`,
    requestKey: crypto.randomUUID()
  })
  expect(started.status).toBe(201)
  const { sessionId } = Schema.decodeUnknownSync(PublicCheckout)(await started.json())
  return `/v1/public/checkout_sessions/${sessionId}`
}

/** One shopper on the payment page: a new payment, a new email and a newly typed card. */
const payByCard = async (sold: Shop, number: string, shopper?: Shopper): Promise<Response> => {
  const session = await open(sold)
  const kept = await send(`${session}/card_tokens`, { card: { number, expMonth: 12, expYear: 2030, cvc: "864" } })
  expect(kept.status).toBe(201)
  const { id } = Schema.decodeUnknownSync(TokenCreateResponse)(await kept.json())
  return send(`${session}/confirm`, { paymentMethod: { _tag: "card", token: id } }, shopper)
}

const payByPhone = async (sold: Shop, phoneNumber: string, shopper?: Shopper): Promise<Response> =>
  send(
    `${await open(sold)}/confirm`,
    { paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber } },
    shopper
  )

const decodeCode = Schema.decodeUnknownSync(Schema.Struct({ error: Schema.Struct({ code: Schema.String }) }))
const declined = async (response: Response) => expect(decodeCode(await response.json()).error.code).toBe("payment_declined")
const blocked = async (response: Response) => expectErrorCode(response, 402, "payment_blocked")

const last = async ({ key }: Shop) => {
  const { data } = decodePayments(await (await get("/v1/payments?limit=1", key)).json())
  return data[0]
}

const kept = () =>
  env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM card_tries) AS tries, (SELECT COUNT(*) FROM fraud_velocity) AS counts"
  ).first<{ tries: number; counts: number }>()

const codeOf = (merchant: string, number: string) =>
  Effect.runPromise(cardFingerprintOf(env.VAULT_KEK, merchant, number))

const refusing = { declineCode: "do_not_honor" }

describe("card testing", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("refuses a card typed again and again, before it reaches a bank", async () => {
    const sold = await shop("live", refusing)
    for (let tries = 0; tries < 5; tries += 1) {
      await declined(await payByCard(sold, cards[0], { address: `41.85.160.${tries}` }))
    }
    await blocked(await payByCard(sold, cards[0], { address: "41.85.160.99" }))

    const payment = await last(sold)
    expect(payment?.state).toBe("failed")
    expect(payment?.attempts).toHaveLength(0)
    expect(payment?.fraud?.reasons[0]).toBe("This card was tried 5 times in the last hour without a payment.")
    await declined(await payByCard(sold, cards[1], { address: "41.85.160.99" }))
  })

  it("refuses an address that tries many cards, and nobody else", async () => {
    const sold = await shop("live", refusing)
    for (const card of cards.slice(0, 10)) {
      await declined(await payByCard(sold, card, { address: "2001:db8:0:7::1" }))
    }
    await blocked(await payByCard(sold, cards[10], { address: "2001:db8:0:7:ffff::2" }))
    await declined(await payByCard(sold, cards[10], { address: "2001:db8:0:8::1" }))
  })

  it("still takes mobile money from that address", async () => {
    const sold = await shop("live", refusing)
    for (const card of cards.slice(0, 10)) {
      await payByCard(sold, card, { address: "41.85.160.7" })
    }
    await env.DB.prepare("DELETE FROM connector_accounts").run()
    await addSimulator()
    await env.DB.prepare("UPDATE connector_accounts SET mode = 'live'").run()
    const answer = await send(
      `${await open(sold)}/confirm`,
      { paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348000000000" } },
      { address: "41.85.160.7" }
    )
    expect(answer.status).toBe(200)
  })

  it("counts payments sent all at once", async () => {
    const sold = await shop("live", refusing)
    const answers = await Promise.all(
      Array.from({ length: 9 }, (_, index) => payByCard(sold, cards[0], { address: `41.85.160.${index}` }))
    )
    const codes = await Promise.all(answers.map((answer) => answer.text()))
    expect(codes.filter((body) => body.includes("payment_declined")).length).toBeLessThanOrEqual(5)
  })

  it("stops one address from sending mobile money prompts to many phones", async () => {
    const sold = await shop("live", refusing)
    for (let tries = 10; tries < 30; tries += 1) {
      await declined(await payByPhone(sold, `+23480312345${tries}`, { address: "41.85.160.7" }))
    }
    await blocked(await payByPhone(sold, "+2348031234599", { address: "41.85.160.7" }))
    await declined(await payByPhone(sold, "+2348031234599", { address: "41.85.160.8" }))
    // The card count starts from zero: the two are never added together.
    await declined(await payByCard(sold, cards[0], { address: "41.85.160.7" }))
  })

  it("lets a shopper abroad pay with their number from home, and tells the seller", async () => {
    const sold = await shop("test")
    const answer = await payByPhone(sold, "+2348031234567", { country: "FR" })
    expect(answer.status).toBe(200)
    const fraud = (await last(sold))?.fraud
    expect(fraud?.decision).toBe("allow")
    expect(fraud?.reasons).toEqual(["The shopper country FR differs from the phone country NG."])
  })

  it("never lets the simulated fraud provider decide a live payment", async () => {
    const sold = await shop("live")
    const paid = await post(
      "/v1/payments",
      {
        amount: { currency: "NGN", amount: "5000" },
        paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
        confirm: true,
        metadata: { email: "fraud-block@example.com" }
      },
      sold.key
    )
    expect(paid.status).toBe(201)
    expect(decodePayment(await paid.json()).fraud?.source).toBe("builtin")
  })

  it("leaves test payments alone", async () => {
    const sold = await shop("test", refusing)
    for (let tries = 0; tries < 7; tries += 1) {
      await declined(await payByCard(sold, cards[0], { address: "41.85.160.7" }))
    }
  })

  it("does not count a provider that is down", async () => {
    const sold = await shop("live", { failureRate: "1" })
    for (let tries = 0; tries < 6; tries += 1) {
      const answer = await payByCard(sold, cards[0], { address: "41.85.160.7" })
      expect(await answer.text()).not.toContain("payment_blocked")
    }
  })

  it("applies the seller's blocked countries and addresses to the payment page", async () => {
    const sold = await shop("test")
    const rules = await put("/v1/fraud_rules", { blocklist: { countries: ["KP"], ips: ["41.85.160.7"] } })
    expect(rules.status).toBe(200)
    await blocked(await payByCard(sold, cards[0], { country: "KP" }))
    await blocked(await payByCard(sold, cards[0], { address: "41.85.160.7" }))
    expect((await payByCard(sold, cards[0], { country: "BJ", address: "41.85.160.8" })).status).toBe(200)
  })

  it("tells the seller what the check found, and never the shopper", async () => {
    const sold = await shop("test")
    const session = await open(sold)
    const answer = await send(`${session}/confirm`, {
      paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348000000000" }
    })
    expect(decodePayment(await answer.json()).fraud).toBeUndefined()
    const view = Schema.decodeUnknownSync(CheckoutSessionView)(await (await SELF.fetch(`${origin}${session}`)).json())
    expect(view.payment.fraud).toBeUndefined()
    expect((await last(sold))?.fraud?.decision).toBe("allow")
  })

  it("forgets tries and counts after two days", async () => {
    const sold = await shop("live")
    await payByCard(sold, cards[0], { address: "41.85.160.7" })
    const day = 24 * 60 * 60 * 1000
    await Effect.runPromise(sweepFraudCounts(env, Date.now()))
    expect((await kept())?.tries).toBe(1)
    await Effect.runPromise(sweepFraudCounts(env, Date.now() + 4 * day))
    expect(await kept()).toEqual({ tries: 0, counts: 0 })
  })
})

it("knows a card again, only at the same seller, without holding its number", async () => {
  const seen = await codeOf(merchantId, cards[0])
  expect(await codeOf(merchantId, cards[0])).toBe(seen)
  expect(await codeOf(merchantId, cards[1])).not.toBe(seen)
  expect(await codeOf(otherMerchantId, cards[0])).not.toBe(seen)
  expect(seen).not.toContain("4242")
})
