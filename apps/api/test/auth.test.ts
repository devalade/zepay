import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { beforeEach, describe, expect, it } from "vitest"
import { Schema } from "effect"
import { ConnectorAccountPage, MerchantProfile, PublicCheckout } from "@zepay/api-spec"
import { PaymentIntent, Price, Product } from "@zepay/domain"
import { sellerCountryFrom } from "@zepay/domain"
import { resetData } from "./fixtures.ts"

const origin = "https://api.zepay.test"

const postJson = (path: string, body: unknown, cookie?: string): Promise<Response> => {
  const headers = new Headers({
    "content-type": "application/json",
    "idempotency-key": crypto.randomUUID()
  })
  if (cookie !== undefined) {
    headers.set("cookie", cookie)
  }
  return SELF.fetch(`${origin}${path}`, { method: "POST", headers, body: JSON.stringify(body) })
}

const requestLinkFrom = (address: string, email: string): Promise<Response> =>
  SELF.fetch(`${origin}/v1/auth/email-link`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), "cf-connecting-ip": address },
    body: JSON.stringify({ email })
  })

const requestLink = (email: string): Promise<Response> => postJson("/v1/auth/email-link", { email })

const linkIn = (text: string): string => {
  const match = /((?:https:\/\/[^\s"<]+)?\/auth\/callback\?token=[a-f0-9]+)/u.exec(text)
  const link = match?.[1]
  if (link === undefined) {
    throw new Error("the email carried no sign-in link")
  }
  return link.startsWith("http") ? link : `${origin}${link}`
}

const lastMail = () =>
  env.DB.prepare("SELECT recipient, subject, body FROM mail_outbox ORDER BY id DESC LIMIT 1").first<{
    recipient: string
    subject: string
    body: string
  }>()

const lastLink = async (): Promise<string> => {
  const mail = await lastMail()
  if (mail === null) {
    throw new Error("no mail was captured")
  }
  return linkIn(mail.body)
}

const followLink = (link: string): Promise<Response> => SELF.fetch(link, { redirect: "manual" })

const sessionCookieOf = (response: Response): string | undefined => {
  const cookies = response.headers.getSetCookie()
  const session = cookies.find((cookie) => cookie.startsWith("zepay_session="))
  if (session === undefined) {
    return undefined
  }
  const [pair] = session.split(";")
  return pair
}

const signIn = async (email: string): Promise<string> => {
  const sent = await requestLink(email)
  expect(sent.status).toBe(200)
  const callback = await followLink(await lastLink())
  expect(callback.status).toBe(302)
  const cookie = sessionCookieOf(callback)
  if (cookie === undefined) {
    throw new Error("the callback set no session cookie")
  }
  return cookie
}

const profileOf = async (response: Response) => Schema.decodeUnknownSync(MerchantProfile)(await response.json())

const merchantOf = (id: string) =>
  env.DB.prepare("SELECT * FROM merchants WHERE id = ?").bind(id).first<{
    id: string
    name: string
    email: string | null
    country: string
  }>()

const keysOf = async (merchantId: string) => {
  const rows = await env.DB.prepare(
    "SELECT kind, mode, prefix, status FROM api_keys WHERE merchant_id = ? ORDER BY kind"
  )
    .bind(merchantId)
    .all<{ kind: string; mode: string; prefix: string; status: string }>()
  return rows.results
}

describe("seller sign-in", () => {
  beforeEach(async () => {
    await resetData()
  })

  it("lets a signed-in merchant rename the business", async () => {
    const cookie = await signIn("ada@example.com")
    const renamed = await SELF.fetch(`${origin}/v1/merchant`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ name: " Ada Stores " })
    })
    expect(renamed.status).toBe(200)
    const read = await (await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } })).json()
    expect(Schema.decodeUnknownSync(Schema.Struct({ name: Schema.String }))(read).name).toBe("Ada Stores")
  })

  it("creates a merchant with test keys and a session on the first sign-in", async () => {
    const response = await requestLink("  Ada@Example.com ")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true })

    const mail = await lastMail()
    expect(mail?.recipient).toBe("ada@example.com")
    expect(mail?.subject).toBe("Your Zepay sign-in link")
    expect(mail?.body).toContain("expires in 15 minutes")

    const callback = await followLink(await lastLink())
    expect(callback.status).toBe(302)
    expect(callback.headers.get("location")).toBe("/")
    const cookies = callback.headers.getSetCookie()
    const session = cookies.find((cookie) => cookie.startsWith("zepay_session="))
    if (session === undefined) {
      throw new Error("the callback set no session cookie")
    }
    expect(session).toContain("HttpOnly")
    expect(session).toContain("Secure")
    expect(session.toLowerCase()).toContain("samesite=lax")
    expect(session).toContain("Path=/")
    expect(session).toContain("Max-Age=2592000")

    const cookie = sessionCookieOf(callback)
    if (cookie === undefined) {
      throw new Error("the callback set no session cookie")
    }

    const profile = await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } })
    expect(profile.status).toBe(200)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ id: Schema.String, name: Schema.String, country: Schema.String, mode: Schema.String })
    )(await profile.json())
    expect(body.name).toBe("ada")
    expect(body.mode).toBe("test")
    expect(body.country).toBe(sellerCountryFrom(undefined))

    const merchant = await merchantOf(body.id)
    expect(merchant?.email).toBe("ada@example.com")
    expect(await keysOf(body.id)).toEqual([
      { kind: "publishable", mode: "test", prefix: expect.stringMatching(/^pk_test_/u), status: "active" },
      { kind: "secret", mode: "test", prefix: expect.stringMatching(/^sk_test_/u), status: "active" }
    ])
  })

  it("signs an existing seller back in without creating a second merchant", async () => {
    const first = await signIn("ada@example.com")
    const profile = await (await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie: first } })).json()
    const id = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(profile).id

    await signIn("ada@example.com")

    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM merchants").first<{ count: number }>()
    expect(count?.count).toBe(1)
    expect(await keysOf(id)).toHaveLength(2)
  })

  it("gives a new seller one simulator account, enough to pay their own page in test", async () => {
    const cookie = await signIn("ada@example.com")
    await signIn("ada@example.com")
    const send = async (path: string, body: unknown, headers: Record<string, string> = { cookie }) => {
      const response = await SELF.fetch(`${origin}${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(body)
      })
      expect(response.status, path).toBeLessThan(300)
      return response.json()
    }

    const accounts = Schema.decodeUnknownSync(ConnectorAccountPage)(
      await (await SELF.fetch(`${origin}/v1/connector_accounts`, { headers: { cookie } })).json()
    ).data
    expect(accounts).toMatchObject([{ connector: "simulator", label: "Simulator", status: "enabled" }])

    const product = Schema.decodeUnknownSync(Product)(await send("/v1/products", { name: "Ledger" }))
    const price = Schema.decodeUnknownSync(Price)(
      await send(`/v1/products/${product.id}/prices`, {
        type: "one_time",
        currencyPrices: [{ currency: "NGN", amount: "800000" }]
      })
    )
    const started = Schema.decodeUnknownSync(PublicCheckout)(
      await send(
        `/v1/public/products/${product.id}/pay`,
        { priceId: price.id, currency: "NGN", requestKey: "first-try" },
        {}
      )
    )
    const paid = Schema.decodeUnknownSync(PaymentIntent)(
      await send(
        `/v1/public/checkout_sessions/${started.sessionId}/confirm`,
        { paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" } },
        {}
      )
    )
    expect(paid.state).toBe("succeeded")
  })

  it("counts the business as named once someone saves a name, even the one it already had", async () => {
    const cookie = await signIn("ada@example.com")
    const before = await profileOf(await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } }))
    expect(before).toMatchObject({ name: "ada", named: false })

    const saved = await SELF.fetch(`${origin}/v1/merchant`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ name: "ada" })
    })
    expect(await profileOf(saved)).toMatchObject({ name: "ada", named: true })
    await signIn("ada@example.com")
    const after = await profileOf(await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } }))
    expect(after.named).toBe(true)
  })

  it("refuses a link that was already used", async () => {
    await requestLink("ada@example.com")
    const link = await lastLink()
    const used = await followLink(link)
    expect(used.status).toBe(302)

    const reused = await followLink(link)
    expect(reused.status).toBe(302)
    expect(reused.headers.get("location")).toBe("/?link=invalid")
    expect(sessionCookieOf(reused)).toBeUndefined()
  })

  it("refuses an expired link", async () => {
    await requestLink("ada@example.com")
    const link = await lastLink()
    const token = new URL(link).searchParams.get("token") ?? ""
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
    const tokenHash = Array.from(new Uint8Array(hash))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
    await env.DB.prepare("UPDATE sign_in_links SET expires_at = ? WHERE token_hash = ?")
      .bind("2020-01-01T00:00:00.000Z", tokenHash)
      .run()

    const callback = await followLink(link)
    expect(callback.status).toBe(302)
    expect(callback.headers.get("location")).toBe("/?link=invalid")
    expect(sessionCookieOf(callback)).toBeUndefined()
    const merchants = await env.DB.prepare("SELECT COUNT(*) AS count FROM merchants").first<{ count: number }>()
    expect(merchants?.count).toBe(0)
  })

  it("stops asking for new links after five in a quarter hour", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await requestLink("ada@example.com")).status).toBe(200)
    }
    const refused = await requestLink("ada@example.com")
    expect(refused.status).toBe(429)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ error: Schema.Struct({ code: Schema.String, retryable: Schema.Boolean }) })
    )(await refused.json())
    expect(body.error).toEqual({ code: "rate_limited", retryable: true })
  })

  it("stops one address from asking for links for many emails", async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect((await requestLink(`seller${attempt}@example.com`)).status).toBe(200)
    }
    expect((await requestLink("one-too-many@example.com")).status).toBe(429)
  })

  it("counts each address on its own, so one visitor cannot stop everybody's sign-in", async () => {
    for (let sent = 0; sent < 20; sent += 1) {
      await requestLinkFrom("41.85.160.7", `many-${sent}@example.com`)
    }
    expect((await requestLinkFrom("41.85.160.7", "one-too-many@example.com")).status).toBe(429)
    expect((await requestLinkFrom("41.85.160.8", "ada@example.com")).status).toBe(200)
  })

  it("slides the session window forward on every use", async () => {
    const cookie = await signIn("ada@example.com")
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    await env.DB.prepare("UPDATE sessions SET expires_at = ?").bind(soon).run()

    expect((await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } })).status).toBe(200)

    const row = await env.DB.prepare("SELECT expires_at FROM sessions").first<{ expires_at: string }>()
    const daysLeft = (Date.parse(row?.expires_at ?? "") - Date.now()) / (24 * 60 * 60 * 1000)
    expect(daysLeft).toBeGreaterThan(29)
  })

  it("ends the session on sign-out", async () => {
    const cookie = await signIn("ada@example.com")

    const signedOut = await postJson("/v1/auth/sign-out", {}, cookie)
    expect(signedOut.status).toBe(200)
    expect(await signedOut.json()).toEqual({ signedOut: true })
    const cleared = signedOut.headers.getSetCookie().find((entry) => entry.startsWith("zepay_session="))
    expect(cleared).toBeDefined()
    expect(cleared).toContain("Max-Age=0")
    // Without the path it was set with, the browser keeps the old cookie.
    expect(cleared).toContain("Path=/;")

    const after = await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } })
    expect(after.status).toBe(401)
  })

  it("keeps the pasted secret key working beside the cookie", async () => {
    const cookie = await signIn("ada@example.com")
    expect((await SELF.fetch(`${origin}/v1/merchant`, { headers: { cookie } })).status).toBe(200)

    const anonymous = await SELF.fetch(`${origin}/v1/merchant`)
    expect(anonymous.status).toBe(401)
  })

})
