import { afterEach, describe, expect, it, vi } from "vitest"
import { Zepay } from "../src/public.ts"
import { failureOf, json, key, zepayWith } from "./support.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const refused = (secretKey?: string) => failureOf(new Zepay({ secretKey, fetch: () => Promise.resolve(json({})) }).access("user_123"))

describe("the secret key", () => {
  it("comes from ZEPAY_SECRET_KEY and says the mode", () => {
    vi.stubEnv("ZEPAY_SECRET_KEY", `sk_live_${"ab".repeat(32)}\n`)
    expect(new Zepay().mode).toBe("live")
    expect(new Zepay({ secretKey: key }).mode).toBe("test")
  })

  it("is sent with each call", async () => {
    const { zepay, sent } = zepayWith([json({ userId: "user_123", products: [] })])
    await zepay.access("user_123")
    expect(sent[0]?.authorization).toBe(`Bearer ${key}`)
  })

  it("does not stop a build that has no key; the first call says what to do", async () => {
    vi.stubEnv("ZEPAY_SECRET_KEY", "")
    const zepay = new Zepay()
    expect(zepay.mode).toBeUndefined()

    const error = await failureOf(zepay.access("user_123"))
    expect(error.code).toBe("secret_key_missing")
    expect(error.message).toContain("Set ZEPAY_SECRET_KEY")
  })

  it("explains a publishable key and a malformed one without repeating it", async () => {
    const publishable = await refused(`pk_test_${"ab".repeat(32)}`)
    expect(publishable.code).toBe("secret_key_invalid")
    expect(publishable.message).toContain("publishable key")

    const malformed = await refused("sk_prod_hunter2")
    expect(malformed.code).toBe("secret_key_invalid")
    expect(malformed.message).toContain("sk_test_ or sk_live_")
    expect(malformed.message).not.toContain("hunter2")
  })

  it("is refused in a page and in a React Native app", async () => {
    vi.stubGlobal("window", {})
    vi.stubGlobal("document", {})
    expect((await refused(key)).code).toBe("secret_key_in_browser")

    vi.unstubAllGlobals()
    vi.stubGlobal("navigator", { product: "ReactNative" })
    expect((await refused(key)).code).toBe("secret_key_in_browser")
  })

  it("does not show when the client is printed", () => {
    expect(JSON.stringify(new Zepay({ secretKey: key }))).not.toContain(key)
  })
})
