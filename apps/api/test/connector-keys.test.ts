import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectorAccount, ConnectorAccountPage, ConnectorAccountTestResult } from "@zepay/api-spec"
import {
  addSimulator,
  authHeaders,
  cardPayment,
  expectErrorCode,
  get,
  otherMerchantId,
  patch,
  post,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const decodeAccount = Schema.decodeUnknownSync(ConnectorAccount)
const decodePage = Schema.decodeUnknownSync(ConnectorAccountPage)
const decodeTest = Schema.decodeUnknownSync(ConnectorAccountTestResult)

const otherKey = "sk_test_abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdef"

/** Stands in for the provider: nothing here leaves the machine. */
const providerAnswers = (status: number) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("{}", { status })))

const connect = (secretKey: string) =>
  post("/v1/connector_accounts", { connector: "paystack", credentials: { secretKey } })

const connectWith = (connector: string, credentials: Readonly<Record<string, string>>) =>
  post("/v1/connector_accounts", { connector, credentials })

const accounts = async () => decodePage(await (await get("/v1/connector_accounts")).json()).data

const remove = (id: string, key?: string) =>
  SELF.fetch(`https://api.zepay.test/v1/connector_accounts/${id}`, { method: "DELETE", headers: authHeaders(key) })

const check = async (id: string) => {
  const response = await post(`/v1/connector_accounts/${id}/test`, {})
  expect(response.status).toBe(200)
  return decodeTest(await response.json())
}

describe("connector keys", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("saves an account only once the provider accepts the key", async () => {
    const provider = providerAnswers(200)
    const response = await connect("sk_test_accepted")
    expect(response.status).toBe(201)
    expect(provider).toHaveBeenCalledTimes(1)
    expect(String(provider.mock.calls[0]?.[0])).toBe("https://api.paystack.co/balance")
    expect(await accounts()).toHaveLength(1)
  })

  it("saves nothing for a refused key or a provider that does not answer", async () => {
    providerAnswers(401)
    await expectErrorCode(await connect("sk_test_wrong"), 502, "connector_auth_failed")
    vi.restoreAllMocks()
    providerAnswers(503)
    await expectErrorCode(await connect("sk_test_accepted"), 503, "connector_unavailable")
    expect(await accounts()).toEqual([])
  })

  it("keeps the old key when the new one is refused", async () => {
    providerAnswers(200)
    const account = decodeAccount(await (await connect("sk_test_first")).json())
    vi.restoreAllMocks()
    providerAnswers(401)
    await expectErrorCode(
      await patch(`/v1/connector_accounts/${account.id}`, { label: "renamed", credentials: { secretKey: "nope" } }),
      502,
      "connector_auth_failed"
    )
    const [kept] = await accounts()
    expect(kept?.label).toBeUndefined()
    vi.restoreAllMocks()
    const provider = providerAnswers(200)
    expect(await check(account.id)).toMatchObject({ ok: true, checked: true })
    expect(new Headers(provider.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer sk_test_first")
  })

  it("answers a test with ok false for a refused key, and an error when the provider is down", async () => {
    providerAnswers(200)
    const account = decodeAccount(await (await connect("sk_test_first")).json())
    vi.restoreAllMocks()
    providerAnswers(401)
    expect(await check(account.id)).toMatchObject({ ok: false, checked: true, connector: "paystack" })
    vi.restoreAllMocks()
    providerAnswers(500)
    await expectErrorCode(await post(`/v1/connector_accounts/${account.id}/test`, {}), 503, "connector_unavailable")
  })

  it("sends live Adyen keys to the merchant's own live host, and never quietly to the test one", async () => {
    const provider = providerAnswers(200)
    const keys = { apiKey: "key", merchantAccount: "ZepayECOM", hmacKey: "00" }
    const sandbox = { ...keys, baseUrl: "https://checkout-test.adyen.com/v71" }
    const askedAbout = () => String(provider.mock.calls.at(-1)?.[0])

    await expectErrorCode(await connectWith("adyen", keys), 422, "validation_failed")
    await expectErrorCode(await connectWith("adyen", { ...keys, urlPrefix: "evil.example/" }), 422, "validation_failed")
    expect(provider).not.toHaveBeenCalled()

    const account = decodeAccount(await (await connectWith("adyen", sandbox)).json())
    expect(account.sandbox).toBe(true)
    expect(askedAbout()).toBe("https://checkout-test.adyen.com/v71/paymentMethods")

    const path = `/v1/connector_accounts/${account.id}`
    await expectErrorCode(await patch(path, { credentials: { baseUrl: "" } }), 422, "validation_failed")
    const moved = await patch(path, { credentials: { apiKey: "live", baseUrl: "", urlPrefix: "1797a841fbb37ca7-AdyenDemo" } })
    expect(decodeAccount(await moved.json()).sandbox).toBe(false)
    expect(askedAbout()).toBe("https://1797a841fbb37ca7-adyendemo-checkout-live.adyenpayments.com/checkout/v71/paymentMethods")
    await expectErrorCode(await patch(path, { credentials: { urlPrefix: "" } }), 422, "validation_failed")
    expect((await accounts())[0]?.sandbox).toBe(false)
  })

  it("asks a new Checkout.com account for its client ID", async () => {
    const provider = providerAnswers(200)
    const keys = { secretKey: "sk_abc", webhookSecret: "hook" }
    await expectErrorCode(await connectWith("checkout", keys), 422, "validation_failed")
    const account = decodeAccount(await (await connectWith("checkout", { ...keys, clientId: "cli_vkuhvk4vjn2edkps7dfsq6emqm" })).json())
    expect(account.sandbox).toBe(false)
    expect(String(provider.mock.calls.at(-1)?.[0])).toContain("https://vkuhvk4v.api.checkout.com/")
  })

  it("replaces one credential and keeps the others, and drops one sent empty", async () => {
    const provider = providerAnswers(200)
    const account = decodeAccount(
      await (
        await post("/v1/connector_accounts", {
          connector: "feexpay",
          credentials: {
            apiKey: "first-key",
            shopId: "shop-1",
            webhookSecret: "hook",
            baseUrl: "https://sandbox-api.feexpay.me"
          }
        })
      ).json()
    )
    const askedAbout = () => String(provider.mock.calls.at(-1)?.[0])
    const bearer = () => new Headers(provider.mock.calls.at(-1)?.[1]?.headers).get("authorization")

    expect((await patch(`/v1/connector_accounts/${account.id}`, { credentials: { apiKey: "second-key" } })).status).toBe(
      200
    )
    expect(bearer()).toBe("Bearer second-key")
    expect(askedAbout()).toBe("https://sandbox-api.feexpay.me/api/balance/public/getByShop/shop-1")

    expect((await patch(`/v1/connector_accounts/${account.id}`, { credentials: { baseUrl: "" } })).status).toBe(200)
    expect(askedAbout()).toBe("https://api-v2.feexpay.me/api/balance/public/getByShop/shop-1")

    await expectErrorCode(
      await patch(`/v1/connector_accounts/${account.id}`, { credentials: { shopId: "" } }),
      422,
      "validation_failed"
    )
    expect(await check(account.id)).toMatchObject({ ok: true })
    expect(askedAbout()).toBe("https://api-v2.feexpay.me/api/balance/public/getByShop/shop-1")
    expect(bearer()).toBe("Bearer second-key")
  })

  it("takes an id chosen by the caller, once, whoever asks", async () => {
    const id = "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"
    const simulator = { id, connector: "simulator", credentials: {} }
    const response = await post("/v1/connector_accounts", simulator)
    expect(response.status).toBe(201)
    expect(decodeAccount(await response.json()).id).toBe(id)

    await seedMerchant(otherMerchantId, otherKey)
    const mine = await (await post("/v1/connector_accounts", simulator)).text()
    const theirs = await post("/v1/connector_accounts", simulator, otherKey)
    await expectErrorCode(theirs.clone(), 422, "validation_failed")
    const theirText = await theirs.text()
    expect(theirText).not.toContain("mer_")
    expect(JSON.parse(theirText)).toMatchObject({ error: { code: "validation_failed" } })
    expect(mine).toContain("validation_failed")
    expect(await accounts()).toHaveLength(1)
    expect(decodePage(await (await get("/v1/connector_accounts", otherKey)).json()).data).toEqual([])
    await expectErrorCode(
      await post(`/v1/connector_accounts/${id}/test`, {}, otherKey),
      422,
      "validation_failed"
    )
  })

  it("removes an account nothing went through, and keeps one that took a payment", async () => {
    await seedMerchant(otherMerchantId, otherKey)
    const unused = await addSimulator()
    await expectErrorCode(await remove(unused.id, otherKey), 422, "validation_failed")
    const removed = await remove(unused.id)
    expect(removed.status).toBe(200)
    expect(decodeAccount(await removed.json()).id).toBe(unused.id)
    expect(await accounts()).toEqual([])

    const used = await addSimulator()
    const paid = await post("/v1/payments", cardPayment("2000"))
    expect(paid.status).toBe(201)
    await expectErrorCode(await remove(used.id), 409, "connector_account_in_use")
    expect(await accounts()).toHaveLength(1)
  })

  it("saves unchecked when the provider offers no way to check", async () => {
    const provider = providerAnswers(401)
    const response = await post("/v1/connector_accounts", {
      connector: "kkiapay",
      credentials: { publicKey: "public", privateKey: "private", secretKey: "secret", webhookSecret: "hook" }
    })
    expect(response.status).toBe(201)
    const account = decodeAccount(await response.json())
    expect(await check(account.id)).toMatchObject({ ok: true, checked: false })
    expect(provider).not.toHaveBeenCalled()
  })
})
