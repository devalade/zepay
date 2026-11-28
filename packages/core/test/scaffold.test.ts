import { expect, it } from "vitest"

it("resolves the package entry point through its workspace name", async () => {
  const entry = await import("@zepay/core")

  expect(entry).toBeTypeOf("object")
})
