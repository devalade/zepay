import { describe, expect, it } from "vitest"
import * as core from "@zepay/core"

describe("@zepay/core", () => {
  it("resolves through the package exports map", () => {
    expect(core).toBeTypeOf("object")
  })
})
