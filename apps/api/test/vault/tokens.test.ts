import { env } from "cloudflare:workers"
import { runInDurableObject, SELF } from "cloudflare:test"
import { Cause, Effect, Exit, Option, Predicate, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { TokenCreateResponse } from "@zepay/api-spec"
import { MerchantId } from "@zepay/domain"
import type { TokenId } from "@zepay/domain"
import { detokenizeCard } from "../../src/vault/client.ts"
import {
  apiKey,
  expectErrorCode,
  hashOf,
  merchantId,
  otherMerchantId,
  post,
  resetData,
  seed,
  seedMerchant
} from "../fixtures.ts"

const publishedKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const otherPublishedKey = "pk_test_fedcba9876543210fedcba9876543210fedcba9876543210"
const createdAt = "2026-01-01T00:00:00.000Z"
const pan = "4242424242424242"
const card = {
  number: pan,
  expMonth: 12,
  expYear: 2030,
  cvc: "864",
  holderName: "Ada Lovelace"
}

const decodeMerchant = Schema.decodeUnknownSync(MerchantId)

type TokenRow = Record<string, SqlStorageValue> & {
  readonly token: string
  readonly merchant_id: string
  readonly ciphertext: string
  readonly iv: string
  readonly wrapped_dek: string
  readonly key_version: number
  readonly created_at: string
}

const seedApiKey = async (
  merchant: string,
  kind: "secret" | "publishable",
  plaintext: string
): Promise<void> => {
  const hash = await hashOf(plaintext)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  )
    .bind(`key_${hash.slice(0, 24)}`, merchant, kind, hash, plaintext.slice(0, 12), createdAt)
    .run()
}

// `Env.VAULT` is typed structurally because the generated RPC types resolve to
// `error` here, so a test that needs the DO's own storage narrows the stub at
// run time instead of casting it.
const isDurableObjectStub = (value: unknown): value is DurableObjectStub =>
  Predicate.isObject(value) && "fetch" in value && Predicate.isFunction(value.fetch)

const vaultStub = (merchant: string): DurableObjectStub => {
  const stub: unknown = env.VAULT.get(env.VAULT.idFromName(merchant))
  if (!isDurableObjectStub(stub)) {
    throw new Error("the vault namespace did not hand back a durable object stub")
  }
  return stub
}

const clearVault = async (): Promise<void> => {
  for (const merchant of [merchantId, otherMerchantId]) {
    await runInDurableObject(vaultStub(merchant), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM tokens")
    })
  }
}

const storedToken = (merchant: string, token: string): Promise<TokenRow | undefined> =>
  runInDurableObject(vaultStub(merchant), (_instance, state) =>
    state.storage.sql.exec<TokenRow>("SELECT * FROM tokens WHERE token = ?", token).toArray().at(0)
  )

const tokenCount = (merchant: string): Promise<number> =>
  runInDurableObject(
    vaultStub(merchant),
    (_instance, state) =>
      state.storage.sql
        .exec<Record<string, SqlStorageValue> & { n: number }>("SELECT COUNT(*) AS n FROM tokens")
        .one().n
  )

const tokenize = async (): Promise<TokenId> => {
  const response = await post("/v1/tokens", { card }, publishedKey)
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(TokenCreateResponse)(await response.json()).id
}

const failureTag = async (merchant: string, token: TokenId): Promise<string | undefined> => {
  const exit = await Effect.runPromiseExit(detokenizeCard(env, decodeMerchant(merchant), token))
  if (Exit.isSuccess(exit)) {
    return undefined
  }
  const failure = Cause.findErrorOption(exit.cause)
  return Option.isNone(failure) ? undefined : failure.value._tag
}

const d1Dump = async (): Promise<string> => {
  const tables = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"
  ).all<{ name: string }>()
  const dumps: Array<string> = []
  for (const table of tables.results) {
    const rows = await env.DB.prepare(`SELECT * FROM ${table.name}`).all()
    dumps.push(JSON.stringify(rows.results))
  }
  return dumps.join("\n")
}

describe("tokens", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await seedMerchant(otherMerchantId, "sk_test_ffffffffffffffffffffffffffffffffffffffffffffffffffff")
    await seedApiKey(merchantId, "publishable", publishedKey)
    await seedApiKey(otherMerchantId, "publishable", otherPublishedKey)
    await clearVault()
  })

  it("seals a card behind a token and never echoes it back", async () => {
    const response = await post("/v1/tokens", { card }, publishedKey)
    expect(response.status).toBe(201)
    const body = await response.text()
    const created = Schema.decodeUnknownSync(TokenCreateResponse)(JSON.parse(body))

    expect(created.id.startsWith("tok_")).toBe(true)
    expect(Object.keys(created)).toEqual(["id"])
    expect(body).not.toContain(pan)

    const row = await storedToken(merchantId, created.id)
    expect(row).toBeDefined()
    if (row === undefined) {
      return
    }
    const stored = JSON.stringify(row)
    expect(stored).not.toContain(pan)
    // A holder name cannot survive in base64 ciphertext, so a clean row proves
    // the card is sealed rather than written field by field.
    expect(stored).not.toContain("Ada Lovelace")
    expect(row.merchant_id).toBe(merchantId)
    expect(row.key_version).toBe(1)
    expect(row.ciphertext.length).toBeGreaterThan(0)
    expect(row.wrapped_dek.length).toBeGreaterThan(0)

    // No D1 table may hold the PAN, whatever the token endpoint writes.
    expect(await d1Dump()).not.toContain(pan)
  })

  it("detokenizes a token back to the card for the merchant that minted it", async () => {
    const token = await tokenize()
    const opened = await Effect.runPromise(detokenizeCard(env, decodeMerchant(merchantId), token))

    expect(opened.number).toBe(pan)
    expect(opened.expMonth).toBe(12)
    expect(opened.expYear).toBe(2030)
    expect(opened.cvc).toBe("864")
    expect(opened.holderName).toBe("Ada Lovelace")
    expect(opened.brand).toBe("visa")
    expect(opened.last4).toBe("4242")
  })

  it("rejects a token whose ciphertext was tampered with", async () => {
    const token = await tokenize()
    const row = await storedToken(merchantId, token)
    expect(row).toBeDefined()
    if (row === undefined) {
      return
    }
    const flipped = row.ciphertext.charAt(4) === "A" ? "B" : "A"
    const tampered = `${row.ciphertext.slice(0, 4)}${flipped}${row.ciphertext.slice(5)}`
    await runInDurableObject(vaultStub(merchantId), (_instance, state) => {
      state.storage.sql.exec("UPDATE tokens SET ciphertext = ? WHERE token = ?", tampered, token)
    })

    expect(await failureTag(merchantId, token)).toBe("VaultTokenInvalid")
  })

  it("rejects a token sealed under a key version this deployment cannot open", async () => {
    const token = await tokenize()
    await runInDurableObject(vaultStub(merchantId), (_instance, state) => {
      state.storage.sql.exec("UPDATE tokens SET key_version = 2 WHERE token = ?", token)
    })

    expect(await failureTag(merchantId, token)).toBe("VaultTokenInvalid")
  })

  it("rejects a token presented by another merchant", async () => {
    const token = await tokenize()
    expect(await failureTag(otherMerchantId, token)).toBe("VaultTokenInvalid")

    // Even a row copied into the wrong instance is refused, because the row
    // carries the merchant that sealed it.
    const row = await storedToken(merchantId, token)
    expect(row).toBeDefined()
    if (row === undefined) {
      return
    }
    await runInDurableObject(vaultStub(otherMerchantId), (_instance, state) => {
      state.storage.sql.exec(
        `INSERT INTO tokens (token, merchant_id, ciphertext, iv, wrapped_dek, key_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        row.token,
        row.merchant_id,
        row.ciphertext,
        row.iv,
        row.wrapped_dek,
        row.key_version,
        row.created_at
      )
    })

    expect(await failureTag(otherMerchantId, token)).toBe("VaultTokenInvalid")
  })

  it("rejects a secret key, a missing key and an unknown publishable key", async () => {
    await expectErrorCode(await post("/v1/tokens", { card }, apiKey), 401, "unauthorized")
    const anonymous = await SELF.fetch("https://api.zepay.test/v1/tokens", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ card })
    })
    await expectErrorCode(anonymous, 401, "unauthorized")
    await expectErrorCode(await post("/v1/tokens", { card }, "pk_test_deadbeef"), 401, "unauthorized")
  })

  it("refuses a malformed or expired card before anything is sealed", async () => {
    await expectErrorCode(
      await post("/v1/tokens", { card: { ...card, number: "4242424242424241" } }, publishedKey),
      422,
      "validation_failed"
    )
    await expectErrorCode(
      await post("/v1/tokens", { card: { ...card, expYear: 2020 } }, publishedKey),
      422,
      "validation_failed"
    )
    await expectErrorCode(
      await post("/v1/tokens", { card: { ...card, cvc: "12" } }, publishedKey),
      422,
      "validation_failed"
    )
    expect(await tokenCount(merchantId)).toBe(0)
  })
})
