import { env } from "cloudflare:workers"
import { Predicate, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentIntent } from "@zepay/domain"
import { MerchantId, TokenId } from "@zepay/domain"
import { TokenCreateResponse } from "@zepay/api-spec"
import { NetworkTokenStatusCommand } from "../src/vault/protocol.ts"
import type { VaultStub } from "../src/vault/protocol.ts"
import {
  addSimulator,
  hashOf,
  merchantId,
  post,
  resetData,
  seed
} from "./fixtures.ts"

const publishedKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const createdAt = "2026-01-01T00:00:00.000Z"
const pan = "4242424242424242"
const card = {
  number: pan,
  expMonth: 12,
  expYear: 2030,
  cvc: "864",
  holderName: "Ada Lovelace"
}

const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)
const decodeToken = Schema.decodeUnknownSync(TokenId)
const decodeMerchant = Schema.decodeUnknownSync(MerchantId)

const seedPublishableKey = async (): Promise<void> => {
  const hash = await hashOf(publishedKey)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, 'publishable', ?, ?, 'active', ?)`
  )
    .bind(`key_${hash.slice(0, 24)}`, merchantId, hash, publishedKey.slice(0, 12), createdAt)
    .run()
}

const isVaultStub = (value: unknown): value is VaultStub =>
  Predicate.isObject(value) && "networkToken" in value && Predicate.isFunction(value.networkToken)

const vaultStub = (): VaultStub => {
  const stub: unknown = env.VAULT.get(env.VAULT.idFromName(merchantId))
  if (!isVaultStub(stub)) {
    throw new Error("the vault namespace did not hand back a network-token stub")
  }
  return stub
}

const savedCard = async (): Promise<TokenId> => {
  const response = await post("/v1/tokens", { card }, publishedKey)
  expect(response.status).toBe(201)
  return decodeToken(
    Schema.decodeUnknownSync(TokenCreateResponse)(await response.json()).id
  )
}

const suspend = async (token: TokenId): Promise<void> => {
  const command = Schema.encodeSync(NetworkTokenStatusCommand)({
    merchantId: decodeMerchant(merchantId),
    token,
    status: "suspended"
  })
  const response = await vaultStub().setNetworkTokenStatus(JSON.stringify(command))
  expect(JSON.parse(response).ok).toBe(true)
}

const offSessionPayment = async (token: TokenId): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", {
    amount: { currency: "NGN", amount: "5000" },
    paymentMethod: { _tag: "card", token },
    offSession: true,
    confirm: true
  })
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

const paymentEvents = async (intentId: string): Promise<string> => {
  const rows = await env.DB.prepare(
    "SELECT event_json FROM payment_events WHERE intent_id = ? ORDER BY sequence ASC"
  )
    .bind(intentId)
    .all<{ event_json: string }>()
  return rows.results.map((row) => row.event_json).join("\n")
}

describe("network tokens on a payment", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await seedPublishableKey()
  })

  it("uses a provisioned network token and keeps the PAN in the vault", async () => {
    await addSimulator()
    const token = await savedCard()
    const payment = await offSessionPayment(token)

    expect(payment.state).toBe("succeeded")
    expect(payment.attempts[0]?.networkToken).toBe(true)
    expect(await paymentEvents(payment.id)).not.toContain(pan)
  })

  it("falls back to the card when the network token is suspended", async () => {
    await addSimulator()
    const token = await savedCard()
    await suspend(token)
    const payment = await offSessionPayment(token)

    expect(payment.state).toBe("succeeded")
    expect(payment.attempts[0]?.networkToken).toBeUndefined()
  })

  it("never sends a network token to an account that does not accept one", async () => {
    await addSimulator({ networkTokens: "false" })
    const token = await savedCard()
    const payment = await offSessionPayment(token)

    expect(payment.state).toBe("succeeded")
    expect(payment.attempts[0]?.networkToken).toBeUndefined()
  })
})
