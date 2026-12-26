import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { MerchantProfile } from "@zepay/api-spec"
import {
  apiKey,
  expectErrorBody,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  patch,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const decode = Schema.decodeUnknownSync(MerchantProfile)
const publishableKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"

const nameOf = async (key: string = apiKey): Promise<string> =>
  decode(await (await get("/v1/merchant", key)).json()).name

const rename = (headers: Record<string, string>): Promise<Response> =>
  SELF.fetch("https://api.zepay.test/v1/merchant", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ name: "Intruder" })
  })

describe("merchant", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("renames the key's merchant, trimmed, and no other", async () => {
    const otherKey = `sk_test_${"b".repeat(48)}`
    await seedMerchant(otherMerchantId, otherKey)
    const theirs = await nameOf(otherKey)

    const response = await patch("/v1/merchant", { name: "  Ada Stores  " })

    expect(response.status).toBe(200)
    expect(decode(await response.json()).name).toBe("Ada Stores")
    expect(await nameOf()).toBe("Ada Stores")
    expect(await nameOf(otherKey)).toBe(theirs)
    expect((await patch("/v1/merchant", { name: "a".repeat(60) })).status).toBe(200)
  })

  it("counts a business without an email as named", async () => {
    expect(decode(await (await get("/v1/merchant")).json()).named).toBe(true)
  })

  it.each(["", "   ", "a".repeat(61)])("refuses the name %j", async (name) => {
    const before = await nameOf()

    const response = await patch("/v1/merchant", { name })

    await expectErrorBody(response, {
      status: 422,
      type: "ValidationFailed",
      code: "validation_failed",
      message: "Validation failed: name must be 1 to 60 characters.",
      retryable: false
    })
    expect(await nameOf()).toBe(before)
  })

  it("refuses a publishable key and no credential", async () => {
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES ('key_publishable', ?, 'publishable', 'test', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind(merchantId, await hashOf(publishableKey), publishableKey.slice(0, 12))
      .run()
    const before = await nameOf()
    const idempotency = { "idempotency-key": crypto.randomUUID() }

    expect((await rename({ ...idempotency, authorization: `Bearer ${publishableKey}` })).status).toBe(401)
    expect((await rename(idempotency)).status).toBe(401)
    expect(await nameOf()).toBe(before)
  })
})
