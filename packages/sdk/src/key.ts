import { ZepayError } from "./error.ts"
import type { Mode } from "./models.ts"
import { isShopperDevice, setting } from "./runtime.ts"

export type SecretKey =
  | { readonly ok: true; readonly value: string; readonly mode: Mode }
  | { readonly ok: false; readonly error: ZepayError }

const secretKey = /^sk_(test|live)_[A-Za-z0-9]+$/u

const refuse = (code: "secret_key_missing" | "secret_key_invalid" | "secret_key_in_browser", message: string): SecretKey => ({
  ok: false,
  error: new ZepayError({ code, message })
})

export const readSecretKey = (given: string | undefined): SecretKey => {
  if (isShopperDevice()) {
    return refuse(
      "secret_key_in_browser",
      "Zepay was used in a page or an app, where anyone can read your secret key. Call it from your server, and send only the checkout url to the page."
    )
  }
  const value = setting(given, "ZEPAY_SECRET_KEY")
  if (value === undefined) {
    return refuse(
      "secret_key_missing",
      "There is no secret key. Set ZEPAY_SECRET_KEY, or use new Zepay({ secretKey }). Your keys are in Developers in the console."
    )
  }
  if (value.startsWith("pk_")) {
    return refuse(
      "secret_key_invalid",
      "This is a publishable key (pk_…), which can only start a payment. Use the secret key, which starts with sk_test_ or sk_live_."
    )
  }
  const mode = secretKey.exec(value)?.[1]
  if (mode !== "test" && mode !== "live") {
    return refuse(
      "secret_key_invalid",
      "This is not a Zepay secret key. It starts with sk_test_ or sk_live_. Copy it again from Developers in the console."
    )
  }
  return { ok: true, value, mode }
}
