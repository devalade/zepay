import { describe, expect, it } from "vitest"
import {
  at,
  failureOf,
  id,
  json,
  payoutBody,
  paymentBody,
  priceBody,
  productBody,
  refundBody,
  subscriptionBody,
  zepayWith
} from "./support.ts"

describe("checkout", () => {
  it("makes one call and gives the url", async () => {
    const url = "https://zepay.zecreator.com/p/prod_1?checkout=chk_1"
    const { zepay, sent } = zepayWith([json({ id: id("chk"), url, expiresAt: at }, 201)])

    const checkout = await zepay.checkout({
      product: id("prod"),
      user: { id: "user_123", email: "awa@boutique.example" },
      returnTo: "https://shop.example/thanks"
    })

    expect(checkout).toEqual({ id: id("chk"), url, expiresAt: new Date(at) })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe("https://zepay.zecreator.com/v1/checkouts")
    expect(sent[0]?.idempotencyKey).toMatch(/^[\da-f-]{36}$/u)
    expect(sent[0]?.body).toEqual({
      productId: id("prod"),
      user: { id: "user_123", email: "awa@boutique.example" },
      returnUrl: "https://shop.example/thanks"
    })
  })
})

describe("access", () => {
  it("answers has() and keeps the list", async () => {
    const products = [{ productId: id("prod"), name: "Ledger", kind: "subscription", since: at, until: at }]
    const { zepay, sent } = zepayWith([json({ userId: "team/42 é", products })])

    const access = await zepay.access("team/42 é")

    expect(access.has(id("prod"))).toBe(true)
    expect(access.has("prod_other")).toBe(false)
    expect(access.products[0]?.until).toEqual(new Date(at))
    expect(sent[0]?.url).toBe("https://zepay.zecreator.com/v1/access/team%2F42%20%C3%A9")
  })

  it("refuses an empty ID instead of asking for something else", async () => {
    const { zepay, sent } = zepayWith([])
    for (const userId of ["", "  ", "..", "."]) {
      expect((await failureOf(zepay.access(userId))).code).toBe("validation_failed")
    }
    expect(sent).toHaveLength(0)
  })
})

describe("payments", () => {
  it("reads a payment in plain values", async () => {
    const { zepay } = zepayWith([json({ ...paymentBody, refunded: { currency: "XOF", amount: "500" } })])

    expect(await zepay.payments.get(id("pay"))).toMatchObject({
      state: "succeeded",
      amount: 5000,
      currency: "XOF",
      refunded: 500,
      user: { id: "user_123", email: "awa@boutique.example" },
      productId: id("prod"),
      subscriptionId: undefined,
      method: { type: "mobile_money", network: "mtn", phoneNumber: "+2290100000000" },
      createdAt: new Date(at)
    })
  })

  it("lists one page when awaited and every payment when iterated", async () => {
    const pages = [
      json({ data: [paymentBody, paymentBody], hasMore: true, nextCursor: "next" }),
      json({ data: [paymentBody], hasMore: false })
    ]
    const { zepay, sent } = zepayWith(pages.map((page) => page.clone()))
    const page = await zepay.payments.list({ limit: 2, state: "succeeded" })
    expect(page.data).toHaveLength(2)
    expect(page.nextCursor).toBe("next")
    expect(sent[0]?.url).toBe("https://zepay.zecreator.com/v1/payments?state=succeeded&limit=2")

    const every = zepayWith(pages)
    let count = 0
    for await (const payment of every.zepay.payments.list({ limit: 2 })) {
      count += payment.id === id("pay") ? 1 : 0
    }
    expect(count).toBe(3)
    expect(every.sent[1]?.url).toContain("cursor=next")
  })

  it("refunds everything without an amount", async () => {
    const { zepay, sent } = zepayWith([json(refundBody, 201)])
    const refund = await zepay.payments.refund(id("pay"))
    expect(refund).toMatchObject({ paymentId: id("pay"), amount: 500, currency: "XOF" })
    expect(sent[0]?.body).toEqual({ paymentId: id("pay") })
  })

  it("refunds a part in the payment's own currency", async () => {
    const { zepay, sent } = zepayWith([json(paymentBody), json(refundBody, 201)])
    await zepay.payments.refund(id("pay"), { amount: 500, reason: "damaged" }, { idempotencyKey: "refund-7" })
    expect(sent[1]?.body).toEqual({
      paymentId: id("pay"),
      amount: { amount: "500", currency: "XOF" },
      reason: "damaged"
    })
    expect(sent[1]?.idempotencyKey).toBe("refund-7")
  })

  it("refuses an amount that is not a whole number before it calls", async () => {
    const { zepay, sent } = zepayWith([])
    for (const amount of [10.5, 0, -5, Number.NaN]) {
      const error = await failureOf(zepay.payments.refund(id("pay"), { amount }))
      expect(error.code).toBe("validation_failed")
      expect(error.message).toContain("1050 for EUR 10.50")
    }
    expect(sent).toHaveLength(0)
  })
})

describe("products", () => {
  const price = { amount: 5000, currency: "XOF", interval: "month", otherCurrencies: [{ amount: 1050, currency: "EUR" }] }

  it("makes a product ready to sell", async () => {
    const { zepay, sent } = zepayWith([json(productBody, 201), json(priceBody, 201)])

    const product = await zepay.products.create({ name: "Ledger", price })

    expect(product.id).toBe(id("prod"))
    expect(product.prices[0]).toMatchObject({ amount: 5000, currency: "XOF", interval: "month" })
    expect(sent[1]?.url).toBe(`https://zepay.zecreator.com/v1/products/${id("prod")}/prices`)
    expect(sent[1]?.body).toEqual({
      type: "recurring",
      interval: "month",
      currencyPrices: [
        { amount: "5000", currency: "XOF" },
        { amount: "1050", currency: "EUR" }
      ]
    })
  })

  it("names the product that was left without a price", async () => {
    const refused = json({ error: { code: "validation_failed", message: "Too small.", retryable: false } }, 422)
    const { zepay } = zepayWith([json(productBody, 201), refused])
    const error = await failureOf(zepay.products.create({ name: "Ledger", price }))
    expect(error.code).toBe("validation_failed")
    expect(error.message).toContain(id("prod"))
    expect(error.message).toContain("addPrice")
  })

  it("lists products with their prices", async () => {
    const { zepay } = zepayWith([json({ data: [{ ...productBody, prices: [priceBody] }], hasMore: false })])
    const { data } = await zepay.products.list()
    expect(data[0]?.prices[0]?.amounts).toHaveLength(2)
  })
})

describe("subscriptions", () => {
  it("reads one with its product and payments", async () => {
    const payments = [{ paymentId: id("pay"), periodIndex: 0, state: "succeeded", amount: paymentBody.amount, createdAt: at }]
    const { zepay } = zepayWith([
      json({ subscription: { ...subscriptionBody, product: { name: "Ledger" } }, periods: [], renewals: [], payments })
    ])
    expect(await zepay.subscriptions.get(id("sub"))).toMatchObject({
      state: "active",
      productName: "Ledger",
      amount: 5000,
      payments: [{ paymentId: id("pay"), amount: 5000 }]
    })
  })

  it("cancels", async () => {
    const { zepay, sent } = zepayWith([json({ ...subscriptionBody, state: "canceling" })])
    expect((await zepay.subscriptions.cancel(id("sub"))).state).toBe("canceling")
    expect(sent[0]?.url).toBe(`https://zepay.zecreator.com/v1/subscriptions/${id("sub")}/cancel`)
  })
})

describe("payouts", () => {
  it("sends money to a wallet and reads it back", async () => {
    const { zepay, sent } = zepayWith([json(payoutBody, 201), json({ ...payoutBody, state: "succeeded" })])
    const recipient = { phoneNumber: "+2290100000000", network: "mtn", country: "BJ" }

    const payout = await zepay.payouts.create({ amount: 2500, currency: "XOF", recipient, reason: "Week 52" })

    expect(payout.state).toBe("processing")
    expect(sent[0]?.body).toEqual({ amount: { amount: "2500", currency: "XOF" }, recipient, reason: "Week 52" })
    expect((await zepay.payouts.get(payout.id)).state).toBe("succeeded")
  })
})
