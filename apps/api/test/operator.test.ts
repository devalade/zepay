import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import {
  AdminApiKey,
  AdminApiKeyCreated,
  AdminApiKeyPage,
  AdminLiveKeys,
  AdminMerchant,
  AdminMerchantPage,
  MerchantProfile
} from "@zepay/api-spec"
import { cardPayment, expectErrorCode, get, post, resetData } from "./fixtures.ts"

const operatorToken = "operator-test-token"

const adminHeaders = (token: string | null): Headers => {
  const headers = new Headers({
    "content-type": "application/json",
    "idempotency-key": crypto.randomUUID()
  })
  if (token !== null) {
    headers.set("authorization", `Bearer ${token}`)
  }
  return headers
}

const adminPost = (path: string, body: unknown, token: string | null = operatorToken): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "POST",
    headers: adminHeaders(token),
    body: JSON.stringify(body)
  })

const adminGet = (path: string, token: string | null = operatorToken): Promise<Response> => {
  const headers = new Headers()
  if (token !== null) {
    headers.set("authorization", `Bearer ${token}`)
  }
  return SELF.fetch(`https://api.zepay.test${path}`, { headers })
}

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema)(value)

const createMerchant = async (name = "Operator Merchant") => {
  const response = await adminPost("/admin/v1/merchants", { name, country: "NG" })
  expect(response.status).toBe(201)
  return decode(AdminMerchant, await response.json())
}

const createKey = async (merchantId: string, kind: "secret" | "publishable", mode: "test" | "live") => {
  const response = await adminPost(`/admin/v1/merchants/${merchantId}/keys`, { kind, mode })
  expect(response.status).toBe(201)
  return decode(AdminApiKeyCreated, await response.json())
}

describe("operator surface", () => {
  beforeEach(async () => {
    await resetData()
  })

  it("refuses an admin call with no token and with a wrong token", async () => {
    await expectErrorCode(await adminPost("/admin/v1/merchants", { name: "Nope", country: "NG" }, null), 401, "unauthorized")
    await expectErrorCode(await adminPost("/admin/v1/merchants", { name: "Nope", country: "NG" }, "wrong-token"), 401, "unauthorized")
    await expectErrorCode(await adminGet("/admin/v1/merchants", null), 401, "unauthorized")
    await expectErrorCode(await adminGet("/admin/v1/merchants", "wrong-token"), 401, "unauthorized")
  })

  it("creates a merchant and a key that pays, then revokes the key", async () => {
    const merchant = await createMerchant()
    const created = await createKey(merchant.id, "secret", "test")

    expect(created.kind).toBe("secret")
    expect(created.mode).toBe("test")
    expect(created.status).toBe("active")
    expect(created.plaintext.startsWith("sk_test_")).toBe(true)
    expect(created.prefix).toBe(created.plaintext.slice(0, 12))
    expect(created.plaintext.length).toBeGreaterThan(32)

    const stored = await env.DB.prepare("SELECT key_hash, prefix FROM api_keys WHERE id = ?")
      .bind(created.id)
      .first<{ key_hash: string; prefix: string }>()
    expect(stored?.prefix).toBe(created.prefix)
    expect(stored?.key_hash).not.toBe(created.plaintext)

    const account = await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, created.plaintext)
    expect(account.status).toBe(201)

    const payment = await post("/v1/payments", cardPayment(), created.plaintext)
    expect(payment.status).toBe(201)

    const page = decode(AdminApiKeyPage, await (await adminGet(`/admin/v1/merchants/${merchant.id}/keys`)).json())
    expect(page.data.map((key) => key.id)).toEqual([created.id])
    expect("plaintext" in (page.data[0] ?? {})).toBe(false)

    const revoked = await adminPost(`/admin/v1/keys/${created.id}/revoke`, {})
    expect(revoked.status).toBe(200)
    expect(decode(AdminApiKey, await revoked.json()).status).toBe("revoked")

    await expectErrorCode(await get("/v1/payments", created.plaintext), 401, "unauthorized")
  })

  it("lists merchants with a cursor", async () => {
    const first = await createMerchant("First Merchant")
    const second = await createMerchant("Second Merchant")

    const page = decode(AdminMerchantPage, await (await adminGet("/admin/v1/merchants?limit=1")).json())
    expect(page.data.map((merchant) => merchant.id)).toEqual([second.id])
    expect(page.hasMore).toBe(true)

    const next = decode(
      AdminMerchantPage,
      await (await adminGet(`/admin/v1/merchants?limit=1&cursor=${page.nextCursor ?? ""}`)).json()
    )
    expect(next.data.map((merchant) => merchant.id)).toEqual([first.id])
    expect(next.hasMore).toBe(false)

    const merchant = decode(
      AdminMerchant,
      await (await adminGet(`/admin/v1/merchants/${first.id}`)).json()
    )
    expect(merchant.name).toBe("First Merchant")
  })

  it("refuses a live key for the simulator and keeps it out of live routing", async () => {
    const merchant = await createMerchant("Live Merchant")
    const live = await createKey(merchant.id, "secret", "live")
    const test = await createKey(merchant.id, "secret", "test")

    expect(live.plaintext.startsWith("sk_live_")).toBe(true)

    await expectErrorCode(
      await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, live.plaintext),
      403,
      "forbidden"
    )

    const account = await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, test.plaintext)
    expect(account.status).toBe(201)

    await expectErrorCode(await post("/v1/payments", cardPayment(), live.plaintext), 422, "no_eligible_connector")

    const payment = await post("/v1/payments", cardPayment(), test.plaintext)
    expect(payment.status).toBe(201)
  })

  it("turns live on by minting a live secret and publishable key", async () => {
    const merchant = await createMerchant("Live Seller")

    const response = await adminPost(`/admin/v1/merchants/${merchant.id}/live-keys`, {})
    expect(response.status).toBe(201)
    const live = decode(AdminLiveKeys, await response.json())
    expect(live.merchantId).toBe(merchant.id)
    expect(live.secretKey.startsWith("sk_live_")).toBe(true)
    expect(live.publishableKey.startsWith("pk_live_")).toBe(true)

    const stored = await env.DB.prepare(
      "SELECT kind, mode FROM api_keys WHERE merchant_id = ? ORDER BY kind"
    )
      .bind(merchant.id)
      .all<{ kind: string; mode: string }>()
    expect(stored.results).toEqual([
      { kind: "publishable", mode: "live" },
      { kind: "secret", mode: "live" }
    ])

    const profile = await get("/v1/merchant", live.secretKey)
    expect(profile.status).toBe(200)
    expect(decode(MerchantProfile, await profile.json()).mode).toBe("live")

    await expectErrorCode(
      await adminPost("/admin/v1/merchants/mer_01ARZ3NDEKTSV4RRFFQ69G5FAV/live-keys", {}),
      404,
      "merchant_not_found"
    )
  })
})
