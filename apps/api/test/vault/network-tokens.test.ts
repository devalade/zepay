import { env } from "cloudflare:workers"
import { runInDurableObject } from "cloudflare:test"
import { Predicate, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import {
  NetworkTokenCryptogramResult,
  NetworkTokenRefreshResult,
  NetworkTokenResult,
  NetworkTokenStatusCommand,
  NetworkTokenCommand,
  NetworkTokenCryptogramCommand,
  NetworkTokenRefreshCommand
} from "../../src/vault/protocol.ts"
import type { VaultStub } from "../../src/vault/protocol.ts"
import { MerchantId, TokenId } from "@zepay/domain"
import type { TokenId as TokenIdType } from "@zepay/domain"
import { TokenCreateResponse } from "@zepay/api-spec"
import {
  hashOf,
  merchantId,
  post,
  resetData,
  seed,
  seedMerchant
} from "../fixtures.ts"

const publishedKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const otherMerchantId = "mer_01ARZ3NDEKTSV4RRFFQ69G5FBW"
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
const decodeToken = Schema.decodeUnknownSync(TokenId)

const seedApiKey = async (merchant: string, plaintext: string): Promise<void> => {
  const hash = await hashOf(plaintext)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, 'publishable', ?, ?, 'active', ?)`
  )
    .bind(`key_${hash.slice(0, 24)}`, merchant, hash, plaintext.slice(0, 12), createdAt)
    .run()
}

const isDurableObjectStub = (value: unknown): value is DurableObjectStub =>
  Predicate.isObject(value) && "fetch" in value && Predicate.isFunction(value.fetch)

const rawVaultStub = (merchant: string): DurableObjectStub => {
  const stub: unknown = env.VAULT.get(env.VAULT.idFromName(merchant))
  if (!isDurableObjectStub(stub)) {
    throw new Error("the vault namespace did not hand back a durable object stub")
  }
  return stub
}

const isVaultStub = (value: unknown): value is VaultStub =>
  Predicate.isObject(value) && "networkToken" in value && Predicate.isFunction(value.networkToken)

const vaultStub = (merchant: string): VaultStub => {
  const stub: unknown = env.VAULT.get(env.VAULT.idFromName(merchant))
  if (!isVaultStub(stub)) {
    throw new Error("the vault namespace did not hand back a network-token stub")
  }
  return stub
}

const clearVault = async (): Promise<void> => {
  for (const merchant of [merchantId, otherMerchantId]) {
    await runInDurableObject(rawVaultStub(merchant), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM tokens")
    })
  }
}

const tokenize = async (): Promise<TokenIdType> => {
  const response = await post("/v1/tokens", { card }, publishedKey)
  expect(response.status).toBe(201)
  const created = Schema.decodeUnknownSync(TokenCreateResponse)(await response.json())
  return decodeToken(created.id)
}

const networkTokenOf = async (token: TokenIdType) => {
  const command = Schema.encodeSync(NetworkTokenCommand)({
    merchantId: decodeMerchant(merchantId),
    token
  })
  const response = await vaultStub(merchantId).networkToken(JSON.stringify(command))
  return Schema.decodeUnknownSync(NetworkTokenResult)(JSON.parse(response))
}

const cryptogramOf = async (token: TokenIdType) => {
  const command = Schema.encodeSync(NetworkTokenCryptogramCommand)({
    merchantId: decodeMerchant(merchantId),
    token,
    amount: { amount: 1000n, currency: "NGN" }
  })
  const response = await vaultStub(merchantId).networkTokenCryptogram(JSON.stringify(command))
  return Schema.decodeUnknownSync(NetworkTokenCryptogramResult)(JSON.parse(response))
}

type TokenRow = Record<string, SqlStorageValue> & {
  readonly network_token_sealed: string | null
}

const storedRow = (token: TokenIdType): Promise<TokenRow | undefined> =>
  runInDurableObject(rawVaultStub(merchantId), (_instance, state) =>
    state.storage.sql
      .exec<TokenRow>("SELECT * FROM tokens WHERE token = ?", token)
      .toArray()
      .at(0)
  )

describe("network tokens", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await seedMerchant(otherMerchantId, "sk_test_ffffffffffffffffffffffffffffffffffffffffffffffffffff")
    await seedApiKey(merchantId, publishedKey)
    await clearVault()
  })

  it("provisions a network token when a card is saved", async () => {
    const token = await tokenize()
    const result = await networkTokenOf(token)

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.networkToken.tokenRef.startsWith("nt_")).toBe(true)
    expect(result.networkToken.status).toBe("active")
    expect(result.networkToken.last4).toBe("4242")
    expect(result.networkToken.expiry).toEqual({ month: 12, year: 2030 })

    const row = await storedRow(token)
    expect(row?.network_token_sealed).not.toBeNull()
    const sealed = JSON.stringify(row)
    expect(sealed).not.toContain(pan)
    expect(sealed).not.toContain(result.networkToken.networkToken)
  })

  it("issues a fresh cryptogram for each use", async () => {
    const token = await tokenize()
    const first = await cryptogramOf(token)
    const second = await cryptogramOf(token)

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    if (!first.ok || !second.ok) {
      return
    }
    expect(first.cryptogram).not.toBe(second.cryptogram)
    expect(first.eci).toBe("05")
  })

  it("keeps the token when the card is reissued and moves last4 and expiry", async () => {
    const token = await tokenize()
    const before = await networkTokenOf(token)
    expect(before.ok).toBe(true)
    if (!before.ok) {
      return
    }

    const command = Schema.encodeSync(NetworkTokenRefreshCommand)({
      merchantId: decodeMerchant(merchantId),
      token,
      card: {
        number: pan,
        expMonth: 3,
        expYear: 2031,
        cvc: "864",
        brand: "visa",
        last4: "1111"
      }
    })
    const refreshed = await vaultStub(merchantId).refreshNetworkToken(JSON.stringify(command))
    expect(Schema.decodeUnknownSync(NetworkTokenRefreshResult)(JSON.parse(refreshed)).ok).toBe(true)

    const after = await networkTokenOf(token)
    expect(after.ok).toBe(true)
    if (!after.ok) {
      return
    }
    expect(after.networkToken.tokenRef).toBe(before.networkToken.tokenRef)
    expect(after.networkToken.networkToken).toBe(before.networkToken.networkToken)
    expect(after.networkToken.last4).toBe("1111")
    expect(after.networkToken.expiry).toEqual({ month: 3, year: 2031 })
  })

  it("refuses a cryptogram for a suspended token", async () => {
    const token = await tokenize()
    const command = Schema.encodeSync(NetworkTokenStatusCommand)({
      merchantId: decodeMerchant(merchantId),
      token,
      status: "suspended"
    })
    const changed = await vaultStub(merchantId).setNetworkTokenStatus(JSON.stringify(command))
    expect(Schema.decodeUnknownSync(NetworkTokenRefreshResult)(JSON.parse(changed)).ok).toBe(true)

    const result = await cryptogramOf(token)
    expect(result.ok).toBe(false)
    if (result.ok) {
      return
    }
    expect(result.error).toBe("NetworkTokenInactive")
  })

  it("refuses a network token for another merchant", async () => {
    const token = await tokenize()
    const command = Schema.encodeSync(NetworkTokenCommand)({
      merchantId: decodeMerchant(otherMerchantId),
      token
    })
    const response = await vaultStub(otherMerchantId).networkToken(JSON.stringify(command))
    const result = Schema.decodeUnknownSync(NetworkTokenResult)(JSON.parse(response))
    expect(result.ok).toBe(false)
    if (result.ok) {
      return
    }
    expect(result.error).toBe("VaultTokenInvalid")
  })
})
