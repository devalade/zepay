import { expect, it } from "vitest"

it("resolves the Effect client through its own entry", async () => {
  const entry = await import("@zepay/sdk/effect")

  expect(entry.makeZepayClient).toBeTypeOf("function")
})
