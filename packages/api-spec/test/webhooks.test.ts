import { expect, it } from "@effect/vitest"
import { isWebhookAddress } from "@zepay/api-spec"

it("accepts an absolute http or https address", () => {
  for (const address of [
    "https://shop.example/webhooks",
    "http://localhost:8787/hooks?source=zepay",
    "http://[::1]:8787/hooks",
    "  https://shop.example  "
  ]) {
    expect(isWebhookAddress(address), address).toBe(true)
  }
})

it("refuses anything else", () => {
  for (const address of [
    "",
    "not a link",
    "shop.example/hooks",
    "ftp://x",
    "https://",
    "https:shop",
    "https:///hooks",
    "javascript:alert(1)",
    "https://user:pass@shop.example",
    "https://user@shop.example",
    "https://shop example/hooks",
    "https://shop%20example/hooks"
  ]) {
    expect(isWebhookAddress(address), address).toBe(false)
  }
})
