import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { beforeEach, describe, expect, it } from "vitest"
import { authHeaders, expectErrorCode, hashOf, merchantId, resetData, seed } from "./fixtures.ts"

const origin = "https://api.zepay.test"
const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"

const payoutBody = JSON.stringify({
  amount: { currency: "XOF", amount: "25000" },
  recipient: { phoneNumber: "+2290195443322", network: "mtn", country: "BJ" }
})

const providerBody = JSON.stringify({ connector: "fedapay", credentials: {} })

const signIn = async (token: string, mode: "test" | "live", confirmedUntil: string | null = null) => {
  const later = new Date(Date.now() + 3_600_000).toISOString()
  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, merchant_id, mode, created_at, last_seen_at, expires_at, confirmed_until)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(await hashOf(token), merchantId, mode, later, later, later, confirmedUntil)
    .run()
}

const browser = (token: string, method: string, path: string, body?: string, authorization = "Bearer ") =>
  SELF.fetch(`${origin}${path}`, {
    method,
    headers: { ...authHeaders(), authorization, cookie: `zepay_session=${token}` },
    ...(body === undefined ? undefined : { body })
  })

const sendMoney = (token: string, authorization?: string) => browser(token, "POST", "/v1/payouts", payoutBody, authorization)
const askCode = (token: string) => browser(token, "POST", "/v1/auth/confirmation")
const typeCode = (token: string, code: string) => browser(token, "PUT", "/v1/auth/confirmation", JSON.stringify({ code }))

const lastCode = async (): Promise<string> => {
  const mail = await env.DB.prepare("SELECT * FROM mail_outbox ORDER BY rowid DESC LIMIT 1").first<{ readonly subject: string }>()
  return /^\d{6}/u.exec(mail?.subject ?? "")?.[0] ?? ""
}

const wrongOf = (code: string): string => (code === "000000" ? "000001" : "000000")

const codeOf = async (response: Response): Promise<string> => /"code":"([a-z_]+)"/u.exec(await response.text())?.[1] ?? ""

describe("the code before live money or live keys move", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await env.DB.prepare("UPDATE merchants SET email = 'seller@example.test'").run()
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES ('key_live', ?, 'secret', 'live', ?, 'sk_live_0123', 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind(merchantId, await hashOf(liveKey))
      .run()
  })

  it("stops a signed-in browser until it types the code, then lets it go on", async () => {
    await signIn("browser", "live")
    await expectErrorCode(await sendMoney("browser"), 403, "confirmation_required")
    await expectErrorCode(await browser("browser", "POST", "/v1/connector_accounts", providerBody), 403, "confirmation_required")

    expect((await askCode("browser")).status).toBe(200)
    const code = await lastCode()
    await expectErrorCode(await typeCode("browser", wrongOf(code)), 422, "confirmation_code_invalid")
    expect((await typeCode("browser", code)).status).toBe(200)

    // No provider is connected, so the payout now fails for its own reason.
    expect(await codeOf(await sendMoney("browser"))).not.toBe("confirmation_required")
    await expectErrorCode(await typeCode("browser", code), 422, "confirmation_code_invalid")
  })

  it("is not asked of an API key, in test, or just after signing in", async () => {
    await signIn("testing", "test")
    await signIn("fresh", "live", new Date(Date.now() + 60_000).toISOString())
    const byKey = await SELF.fetch(`${origin}/v1/payouts`, { method: "POST", headers: authHeaders(liveKey), body: payoutBody })
    for (const response of [byKey, await sendMoney("testing"), await sendMoney("fresh")]) {
      expect(await codeOf(response)).not.toBe("confirmation_required")
    }
  })

  it("is asked again once it is old, and a made-up key does not get around it", async () => {
    await signIn("old", "live", new Date(Date.now() - 1000).toISOString())
    await expectErrorCode(await sendMoney("old"), 403, "confirmation_required")
    expect((await sendMoney("old", `Bearer sk_live_${"f".repeat(48)}`)).status).toBeGreaterThanOrEqual(401)
    expect((await sendMoney("old", `Bearer sk_live_${"f".repeat(48)}`)).status).toBeLessThanOrEqual(403)
  })

  it("works only in the browser that asked, for a few tries", async () => {
    await signIn("mine", "live")
    await signIn("stolen", "live")
    await askCode("mine")
    const code = await lastCode()
    await expectErrorCode(await typeCode("stolen", code), 422, "confirmation_code_invalid")
    for (let tried = 0; tried < 5; tried += 1) {
      await expectErrorCode(await typeCode("mine", wrongOf(code)), 422, "confirmation_code_invalid")
    }
    await expectErrorCode(await typeCode("mine", code), 422, "confirmation_code_invalid")
  })

  it("expires, and only so many are sent", async () => {
    await signIn("browser", "live")
    await askCode("browser")
    const code = await lastCode()
    await env.DB.prepare("UPDATE sessions SET code_expires_at = '2026-01-01T00:00:00.000Z'").run()
    await expectErrorCode(await typeCode("browser", code), 422, "confirmation_code_invalid")

    const answers = [await askCode("browser"), await askCode("browser"), await askCode("browser"), await askCode("browser"), await askCode("browser")]
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 429])
  })
})
