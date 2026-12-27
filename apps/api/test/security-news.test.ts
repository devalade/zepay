import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import worker from "../src/index.ts"
import { authHeaders, hashOf, merchantId, resetData, seed } from "./fixtures.ts"

const logs = "https://logs.example.test/otlp"
const room = "https://chat.example.test/hooks/room"
const email = "adjoa.mensah@example.com"
const liveKeyId = "key_01ARZ3NDEKTSV4RRFFQ69G5FCX"

// The API keeps the settings of its first request, so every call here shares these.
const watched = { ...env, OTEL_EXPORTER_OTLP_ENDPOINT: logs, ALERT_WEBHOOK_URL: room }

const call = (path: string, init: RequestInit) => worker.fetch(new Request(`https://zepay.test${path}`, init), watched)

const listen = () => {
  const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
  const bodiesTo = (address: string): ReadonlyArray<string> =>
    sent.mock.calls.flatMap(([url, init]) => (url === address ? [String(init?.body)] : []))
  return { logs: () => bodiesTo(`${logs}/v1/logs`).join("\n"), alerts: () => bodiesTo(room) }
}

describe("security events", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("tell the log service about a refused key and a made-up link, without repeating either", async () => {
    const heard = listen()
    const guessed = `sk_test_${"f".repeat(48)}`
    expect((await call("/v1/merchant", { headers: authHeaders(guessed) })).status).toBe(401)
    expect((await call("/auth/callback?token=made-up-token", { redirect: "manual" })).status).toBe(302)
    await vi.waitFor(() => {
      expect(heard.logs()).toContain("security.key_refused")
      expect(heard.logs()).toContain("security.sign_in_refused")
    })
    expect(heard.logs()).not.toContain(guessed)
    expect(heard.logs()).not.toContain("made-up-token")
    expect(heard.alerts()).toEqual([])
  })

  it("tell the chat room when a live key ends, and not when a test key is made", async () => {
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES (?, ?, 'secret', 'live', ?, 'sk_live_0123', 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind(liveKeyId, merchantId, await hashOf("a live key"))
      .run()
    const heard = listen()
    const post = { method: "POST", headers: authHeaders() }
    expect((await call("/v1/keys", { ...post, body: JSON.stringify({ kind: "secret" }) })).status).toBe(201)
    expect((await call(`/v1/keys/${liveKeyId}/revoke`, post)).status).toBe(200)
    await vi.waitFor(() => {
      expect(heard.logs()).toContain("security.key_created")
      expect(heard.alerts()).toEqual([JSON.stringify({ text: `Zepay: A seller ended a secret live key (${merchantId})` })])
    })
  })

  it("tell the chat room once when someone asks for too many sign-in links", async () => {
    const heard = listen()
    const ask = async () =>
      (await call("/v1/auth/email-link", { method: "POST", headers: authHeaders(), body: JSON.stringify({ email }) })).status
    const answers = [await ask(), await ask(), await ask(), await ask(), await ask(), await ask(), await ask()]
    expect(answers).toEqual([200, 200, 200, 200, 200, 429, 429])
    await vi.waitFor(() => expect(heard.alerts()).toHaveLength(1))
    expect(heard.alerts().join("") + heard.logs()).not.toContain(email)
  })
})
