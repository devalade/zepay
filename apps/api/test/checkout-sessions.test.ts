import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { CheckoutSessionView, TokenCreateResponse } from "@zepay/api-spec"
import { PaymentIntent } from "@zepay/domain"
import {
  addSimulator,
  apiKey,
  eventsOf,
  expectErrorCode,
  hashOf,
  merchantId,
  otherMerchantId,
  post,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const publishableKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const browseableKey = "pk_test_fedcba9876543210fedcba9876543210fedcba9876543210"
const createdAt = "2026-01-01T00:00:00.000Z"

const decodeView = Schema.decodeUnknownSync(CheckoutSessionView)
const decodeToken = Schema.decodeUnknownSync(TokenCreateResponse)
const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)

const seedKey = async (kind: "secret" | "publishable", plaintext: string): Promise<void> => {
  const hash = await hashOf(plaintext)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  )
    .bind(`key_${hash.slice(0, 24)}`, merchantId, kind, hash, plaintext.slice(0, 12), createdAt)
    .run()
}

const open = (path: string, init?: RequestInit): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, init)

const createSession = async (
  paymentId: string,
  idempotencyKey: string = crypto.randomUUID()
): Promise<CheckoutSessionView> => {
  const response = await SELF.fetch("https://api.zepay.test/v1/checkout_sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "idempotency-key": idempotencyKey
    },
    body: JSON.stringify({ paymentId })
  })
  expect(response.status).toBe(201)
  return decodeView(await response.json())
}

const confirmSession = (
  id: string,
  body: unknown,
  idempotencyKey: string = crypto.randomUUID()
): Promise<Response> =>
  open(`/v1/checkout_sessions/${id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(body)
  })

const createPayment = async (): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", {
    amount: { currency: "NGN", amount: "100000" },
    captureMode: "automatic"
  })
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

beforeEach(async () => {
  await resetData()
  await seed()
  await seedKey("publishable", publishableKey)
  await seedKey("publishable", browseableKey)
  await addSimulator()
})

describe("hosted checkout sessions", () => {
  it("mints a session with the secret key and refuses a publishable one", async () => {
    const payment = await createPayment()

    const refused = await SELF.fetch("https://api.zepay.test/v1/checkout_sessions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${publishableKey}`,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID()
      },
      body: JSON.stringify({ paymentId: payment.id })
    })
    await expectErrorCode(refused, 401, "unauthorized")

    const view = await createSession(payment.id)
    expect(view.session.paymentId).toBe(payment.id)
    expect(view.session.checkoutUrl).toContain(`/checkout/?session=${view.session.id}`)
    // This harness sends no Host header, so the URL is the path the merchant
    // prefixes with its own origin. The deployed Worker answers with the
    // absolute URL built from the request's host.
    expect(view.session.checkoutUrl.startsWith("/checkout/")).toBe(true)
    expect(view.session.id.startsWith("cs_")).toBe(true)
    expect(DateTime.toEpochMillis(view.session.expiresAt)).toBeGreaterThan(
      DateTime.toEpochMillis(view.session.createdAt)
    )
    expect(view.payment.id).toBe(payment.id)
  })

  it("replays the same session for a retried create", async () => {
    const payment = await createPayment()
    const key = crypto.randomUUID()

    const first = await createSession(payment.id, key)
    const second = await createSession(payment.id, key)

    expect(second.session.id).toBe(first.session.id)
    const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM checkout_sessions")
      .first<{ total: number }>()
    expect(rows?.total).toBe(1)
  })

  it("reads the one payment with the session and no key at all", async () => {
    const payment = await createPayment()
    const view = await createSession(payment.id)

    const response = await open(`/v1/checkout_sessions/${view.session.id}`)
    expect(response.status).toBe(200)
    const read = decodeView(await response.json())
    expect(read.session.id).toBe(view.session.id)
    expect(read.payment.amount.amount).toBe(100_000n)
  })

  it("answers an unknown session exactly like a bad key", async () => {
    const response = await open("/v1/checkout_sessions/cs_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    await expectErrorCode(response, 401, "unauthorized")
  })

  it("attaches the customer's card and confirms the payment once", async () => {
    const payment = await createPayment()
    const view = await createSession(payment.id)

    const tokenized = await SELF.fetch("https://api.zepay.test/v1/tokens", {
      method: "POST",
      headers: {
        authorization: `Bearer ${browseableKey}`,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID()
      },
      body: JSON.stringify({
        card: { number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "864" }
      })
    })
    expect(tokenized.status).toBe(201)
    const token = decodeToken(await tokenized.json()).id

    const confirmed = await confirmSession(view.session.id, {
      paymentMethod: { _tag: "card", token }
    })
    expect(confirmed.status).toBe(200)
    const intent = decodeIntent(await confirmed.json())
    expect(intent.state).toBe("succeeded")
    expect(intent.paymentMethod?._tag).toBe("card")
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_method_attached",
      "payment_confirmed",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])

    const again = await confirmSession(view.session.id, { paymentMethod: { _tag: "card", token } })
    await expectErrorCode(again, 409, "invalid_transition")
  })

  it("confirms a mobile money payment the customer pays from their phone", async () => {
    const payment = await createPayment()
    const view = await createSession(payment.id)

    const confirmed = await confirmSession(view.session.id, {
      paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "024 555 0101" }
    })
    expect(confirmed.status).toBe(200)
    const intent = decodeIntent(await confirmed.json())
    expect(intent.state).toBe("succeeded")
    expect(intent.paymentMethod).toEqual({
      _tag: "mobile_money",
      provider: "mtn",
      phoneNumber: "024 555 0101"
    })
  })

  it("refuses to open a session on another merchant's payment", async () => {
    const otherKey = "sk_test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    await seedMerchant(otherMerchantId, otherKey)
    const other = decodeIntent(
      await (await post("/v1/payments", { amount: { currency: "NGN", amount: "100000" } }, otherKey)).json()
    )

    const response = await SELF.fetch("https://api.zepay.test/v1/checkout_sessions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID()
      },
      body: JSON.stringify({ paymentId: other.id })
    })
    await expectErrorCode(response, 404, "payment_not_found")

    const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM checkout_sessions")
      .first<{ total: number }>()
    expect(rows?.total).toBe(0)
  })
})
