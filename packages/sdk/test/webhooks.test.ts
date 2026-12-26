import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest"
import type { Json } from "../src/fields.ts"
import { Zepay } from "../src/public.ts"
import type { Payment, User, WebhookHandlers, WebhookOptions, ZepayError } from "../src/public.ts"
import { at, id, key, payoutBody, paymentBody, refundBody, subscriptionBody } from "./support.ts"

const secret = "whsec_0123456789abcdef0123456789abcdef"
const user = { id: "user_123", email: "awa@boutique.example" }

const hmac = async (withSecret: string, message: string): Promise<string> => {
  const text = new TextEncoder()
  const signer = await crypto.subtle.importKey("raw", text.encode(withSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", signer, text.encode(message)))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

interface Delivery {
  readonly secrets?: ReadonlyArray<string>
  readonly secondsAgo?: number
  readonly change?: (body: string) => string
}

const deliver = async (type: string, more: { readonly [name: string]: Json }, how: Delivery = {}): Promise<Request> => {
  const body = JSON.stringify({ id: id("evt"), type, created: at, data: {}, ...more })
  const timestamp = Math.floor(Date.now() / 1000) - (how.secondsAgo ?? 0)
  const signatures = await Promise.all((how.secrets ?? [secret]).map((each) => hmac(each, `${timestamp}.${body}`)))
  return new Request("https://shop.example/webhooks", {
    method: "POST",
    headers: { "zepay-signature": `t=${timestamp},${signatures.map((signature) => `v1=${signature}`).join(",")}` },
    body: how.change === undefined ? body : how.change(body)
  })
}

const paid = { mode: "test", user, payment: paymentBody }

const receive = (handlers: WebhookHandlers, options: WebhookOptions = {}) =>
  new Zepay({ secretKey: key }).webhooks(handlers, { secret, ...options })

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("a real delivery", () => {
  it("reaches the handler with the payment and the user", async () => {
    const handler = vi.fn<NonNullable<WebhookHandlers["payment.succeeded"]>>()
    const response = await receive({ "payment.succeeded": handler })(await deliver("payment.succeeded", paid))

    expect(response.status).toBe(200)
    expect(handler).toHaveBeenCalledOnce()
    expect(handler.mock.calls[0]?.[0]).toMatchObject({
      id: id("evt"),
      type: "payment.succeeded",
      createdAt: new Date(at),
      mode: "test",
      user,
      payment: { id: id("pay"), amount: 5000, currency: "XOF" }
    })
  })

  it("says when there is no user", async () => {
    const seen: Array<User | undefined> = []
    const handle = receive({ "payment.succeeded": ({ user: buyer }) => seen.push(buyer) })
    await handle(await deliver("payment.succeeded", { payment: paymentBody }))
    expect(seen).toEqual([undefined])
  })

  it("carries what each kind of event is about", async () => {
    const seen: Array<string | undefined> = []
    const handle = receive({
      "payment.failed": ({ error }) => seen.push(error.declineCode),
      "payment.refunded": ({ refund }) => seen.push(refund.id),
      "subscription.ended": ({ subscription, user: subscriber }) => seen.push(subscription.id, subscriber?.id),
      "payout.failed": ({ payout }) => seen.push(payout.id),
      "reconciliation.mismatch_found": ({ mismatch }) => seen.push(mismatch.kind)
    })
    const error = { code: "payment_declined", message: "No.", retryable: false, decline_code: "expired_card" }
    const mismatch = { id: id("rcm"), day: "2026-01-01", kind: "fee_differs", subject: "payin", reference: "x" }
    const responses = [
      await handle(await deliver("payment.failed", { ...paid, error })),
      await handle(await deliver("payment.refunded", { ...paid, data: { refund: refundBody } })),
      await handle(await deliver("subscription.ended", { user, data: subscriptionBody })),
      await handle(await deliver("payout.failed", { data: payoutBody })),
      await handle(await deliver("reconciliation.mismatch_found", { data: mismatch }))
    ]
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200])
    expect(seen).toEqual(["expired_card", id("ref"), id("sub"), "user_123", id("po"), "fee_differs"])
  })

  it("is accepted with the old or the new secret while a secret is rolled", async () => {
    const secrets = ["whsec_new", "whsec_old"]
    for (const mine of secrets) {
      const handle = receive({}, { secret: mine })
      expect((await handle(await deliver("payment.succeeded", paid, { secrets }))).status).toBe(200)
    }
  })

  it("takes its secret from ZEPAY_WEBHOOK_SECRET", async () => {
    vi.stubEnv("ZEPAY_WEBHOOK_SECRET", secret)
    const handle = new Zepay().webhooks({})
    expect((await handle(await deliver("payment.succeeded", paid))).status).toBe(200)
  })

  it("answers 200 to events nobody handles and to ones it does not know", async () => {
    const handle = receive({ "payment.failed": () => undefined })
    for (const type of ["payment.succeeded", "webhook.test", "toString"]) {
      expect((await handle(await deliver(type, {}))).status).toBe(200)
    }
  })
})

describe("a delivery that cannot be trusted", () => {
  it("is refused when it is changed, late, unsigned or signed by someone else", async () => {
    const handler = vi.fn<() => void>()
    const errors: Array<ZepayError> = []
    const handle = receive({ "payment.succeeded": handler }, { onError: (error) => errors.push(error) })
    const unsigned = new Request("https://shop.example/webhooks", { method: "POST", body: "{}" })
    const requests = [
      await deliver("payment.succeeded", paid, { change: (body) => body.replace("5000", "9000") }),
      await deliver("payment.succeeded", paid, { secondsAgo: 301 }),
      await deliver("payment.succeeded", paid, { secondsAgo: -301 }),
      await deliver("payment.succeeded", paid, { secrets: ["whsec_other"] }),
      await deliver("payment.succeeded", paid, { secrets: [] }),
      unsigned
    ]
    for (const request of requests) {
      expect((await handle(request)).status).toBe(401)
    }
    expect(handler).not.toHaveBeenCalled()
    expect(new Set(errors.map((error) => error.code))).toEqual(new Set(["webhook_signature_invalid"]))
  })

  it("is refused when the body was already read", async () => {
    const request = await deliver("payment.succeeded", paid)
    await request.text()
    const response = await receive({}, { onError: () => undefined })(request)
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("untouched")
  })

  it("is refused when it is not a POST", async () => {
    expect((await receive({})(new Request("https://shop.example/webhooks"))).status).toBe(405)
  })
})

describe("a failure on the merchant's side", () => {
  it("answers 500 so Zepay sends the event again, and tells the merchant why", async () => {
    const errors: Array<ZepayError> = []
    const cause = new Error("the database is asleep")
    const broken = [
      () => Promise.reject(cause),
      () => {
        throw cause
      }
    ]
    for (const handler of broken) {
      const handle = receive({ "payment.succeeded": handler }, { onError: (error) => errors.push(error) })
      const response = await handle(await deliver("payment.succeeded", paid))
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain("asleep")
    }
    expect(errors).toHaveLength(2)
    expect(errors[0]).toMatchObject({ code: "webhook_handler_failed", cause })
    expect(errors[0]?.message).toContain("the database is asleep")
  })

  it("answers 500 when there is no secret, so nothing is lost", async () => {
    vi.stubEnv("ZEPAY_WEBHOOK_SECRET", "")
    const errors: Array<ZepayError> = []
    const handle = receive({}, { secret: "", onError: (error) => errors.push(error) })
    expect((await handle(await deliver("payment.succeeded", paid))).status).toBe(500)
    expect(errors[0]?.code).toBe("webhook_secret_missing")
  })

  it("answers 500 to an event it cannot read, rather than dropping it", async () => {
    const errors: Array<ZepayError> = []
    const handle = receive({ "payment.succeeded": () => undefined }, { onError: (error) => errors.push(error) })
    expect((await handle(await deliver("payment.succeeded", {}))).status).toBe(500)
    expect(errors[0]?.message).toContain("payment")
  })
})

it("types each event by its name", () => {
  const handlers: WebhookHandlers = {
    "payment.succeeded": async ({ payment, user: buyer }) => {
      expectTypeOf(payment).toEqualTypeOf<Payment>()
      expectTypeOf(buyer).toEqualTypeOf<User | undefined>()
    },
    // @ts-expect-error a payout event has no payment
    "payout.succeeded": ({ payment }) => expect(payment),
    // @ts-expect-error Zepay sends no event with this name
    "payment.paid": () => undefined
  }
  expect(Object.keys(handlers)).toHaveLength(3)
})
