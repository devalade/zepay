import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { beforeEach, describe, expect, it } from "vitest"
import { Schema } from "effect"
import { SellerApiKey, SellerApiKeyCreated, SellerApiKeyPage } from "@zepay/api-spec"
import {
  apiKey,
  authHeaders,
  expectErrorCode,
  get,
  otherMerchantId,
  post,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const decodePage = Schema.decodeUnknownSync(SellerApiKeyPage)
const decodeCreated = Schema.decodeUnknownSync(SellerApiKeyCreated)
const decodeKey = Schema.decodeUnknownSync(SellerApiKey)

const otherKey = "sk_test_0123456789abcdef0123456789abcdef0123456789abcdef01"

const createKey = (kind: "secret" | "publishable", key: string = apiKey) =>
  post("/v1/keys", { kind }, key)

const listKeys = async (key: string = apiKey) =>
  decodePage(await (await get("/v1/keys", key)).json())

const revokeKey = (id: string, key: string = apiKey) =>
  SELF.fetch(`https://api.zepay.test/v1/keys/${id}/revoke`, {
    method: "POST",
    headers: authHeaders(key)
  })

const keyIdOf = async (merchant: string): Promise<string> => {
  const row = await env.DB.prepare("SELECT id FROM api_keys WHERE merchant_id = ? ORDER BY id LIMIT 1")
    .bind(merchant)
    .first<{ id: string }>()
  if (row === null) {
    throw new Error("the merchant had no key")
  }
  return row.id
}

describe("seller keys", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await seedMerchant(otherMerchantId, otherKey)
  })

  it("lists only the signed-in merchant's keys", async () => {
    const page = await listKeys()
    expect(page.data).toHaveLength(1)
    expect(page.data[0]?.kind).toBe("secret")
    expect(page.data[0]?.prefix).toBe(apiKey.slice(0, 12))
    expect(page.hasMore).toBe(false)
  })

  it("mints a test secret key and shows the plaintext once", async () => {
    const response = await createKey("secret")
    expect(response.status).toBe(201)
    const created = decodeCreated(await response.json())
    expect(created.kind).toBe("secret")
    expect(created.mode).toBe("test")
    expect(created.status).toBe("active")
    expect(created.plaintext).toMatch(/^sk_test_[a-f0-9]{64}$/u)
    expect(created.prefix).toBe(created.plaintext.slice(0, 12))

    const page = await listKeys()
    expect(page.data.map((key) => key.id)).toContain(created.id)
    // The list only ever carries the prefix, never the secret.
    expect(page.data.find((key) => key.id === created.id)?.prefix).toBe(created.prefix)
    expect(JSON.stringify(page)).not.toContain(created.plaintext)

    // The new key works on the same API it was minted from.
    expect((await SELF.fetch("https://api.zepay.test/v1/keys", {
      headers: { authorization: `Bearer ${created.plaintext}` }
    })).status).toBe(200)
  })

  it("mints a test publishable key", async () => {
    const created = decodeCreated(await (await createKey("publishable")).json())
    expect(created.kind).toBe("publishable")
    expect(created.mode).toBe("test")
    expect(created.plaintext).toMatch(/^pk_test_[a-f0-9]{64}$/u)
  })

  it("lists live keys but never mints them", async () => {
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES ('key_01ARZ3NDEKTSV4RRFFQ69G5FCX', ?, 'secret', 'live', 'live-hash', 'sk_live_0123', 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV")
      .run()

    const created = decodeCreated(await (await createKey("secret")).json())
    expect(created.mode).toBe("test")

    const page = await listKeys()
    expect(page.data.some((key) => key.mode === "live")).toBe(true)
  })

  it("revokes a key and the key stops working", async () => {
    const created = decodeCreated(await (await createKey("secret")).json())
    const response = await revokeKey(created.id)
    expect(response.status).toBe(200)
    const revoked = decodeKey(await response.json())
    expect(revoked.id).toBe(created.id)
    expect(revoked.status).toBe("revoked")

    expect((await SELF.fetch("https://api.zepay.test/v1/keys", {
      headers: { authorization: `Bearer ${created.plaintext}` }
    })).status).toBe(401)

    const page = await listKeys()
    expect(page.data.find((key) => key.id === created.id)?.status).toBe("revoked")
  })

  it("refuses to revoke another merchant's key", async () => {
    const response = await revokeKey(await keyIdOf(otherMerchantId))
    await expectErrorCode(response, 422, "validation_failed")
  })

  it("refuses a caller with no key", async () => {
    const response = await SELF.fetch("https://api.zepay.test/v1/keys")
    await expectErrorCode(response, 401, "unauthorized")
  })

  it("never returns a defect for a missing key id", async () => {
    const response = await revokeKey("key_01ARZ3NDEKTSV4RRFFQ69G5FBW")
    await expectErrorCode(response, 422, "validation_failed")
  })
})
