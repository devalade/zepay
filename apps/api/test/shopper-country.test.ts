import { env } from "cloudflare:workers"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentIntent } from "@zepay/domain"
import { decodeSnapshot, encodeAccountIds } from "../src/payments/protocol.ts"
import { addSimulator, cardPayment, expectErrorCode, merchantId, post, resetData, seed } from "./fixtures.ts"

const decodePayment = Schema.decodeUnknownSync(PaymentIntent)

const accountIn = async (country: string): Promise<string> => {
  const { id } = await addSimulator()
  await env.DB.prepare(
    "UPDATE connector_accounts SET capabilities_json = json_set(capabilities_json, '$.countries', json(?)) WHERE id = ?"
  )
    .bind(JSON.stringify([country]), id)
    .run()
  return id
}

const walletPayment = (phoneNumber: string) => ({
  amount: { currency: "XOF", amount: "5000" },
  paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber },
  confirm: true
})

const learnedCountries = async (accountId: string): Promise<ReadonlyArray<string>> => {
  const stub = env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId))
  const snapshot = decodeSnapshot(await stub.snapshot(encodeAccountIds([accountId])))
  return snapshot.stats.map((stat) => stat.key.country)
}

beforeEach(async () => {
  await resetData()
  await seed()
})

describe("a seller in Nigeria", () => {
  it("sends a wallet in Benin to the provider that works there", async () => {
    await accountIn("NG")
    const benin = await accountIn("BJ")
    const response = await post("/v1/payments", walletPayment("+2290197123456"))
    expect(response.status).toBe(201)
    const payment = decodePayment(await response.json())
    expect(payment.attempts.map((attempt) => attempt.connectorAccountId)).toEqual([benin])
    expect(await learnedCountries(benin)).toEqual(["BJ"])
  })

  it("has no provider for a wallet in Benin when all of them work in Nigeria only", async () => {
    await accountIn("NG")
    await expectErrorCode(
      await post("/v1/payments", walletPayment("+2290197123456")),
      422,
      "no_eligible_connector"
    )
  })

  it("still takes a card from France, and learns it as France", async () => {
    const nigeria = await accountIn("NG")
    const response = await post("/v1/payments", { ...cardPayment(), metadata: { shopper_country: "FR" } })
    expect(response.status).toBe(201)
    expect(await learnedCountries(nigeria)).toEqual(["FR"])
  })

  it.each(["XX", "France"])("takes a card when the shopper's country is %s", async (shopperCountry) => {
    const nigeria = await accountIn("NG")
    const response = await post("/v1/payments", {
      ...cardPayment(),
      metadata: { shopper_country: shopperCountry }
    })
    expect(response.status).toBe(201)
    expect(await learnedCountries(nigeria)).toEqual(["NG"])
  })
})
