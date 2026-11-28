import { describe, expect, it } from "vitest"
import * as domain from "@zepay/domain"

describe("@zepay/domain", () => {
  it("resolves through the package exports map", () => {
    expect(domain).toBeTypeOf("object")
  })
})
