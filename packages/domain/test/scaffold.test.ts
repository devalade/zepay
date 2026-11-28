import { expect, it } from "vitest"

it("resolves the package entry point through its workspace name", async () => {
  const entry = await import("@zepay/domain")

  expect(entry).toBeTypeOf("object")
})
