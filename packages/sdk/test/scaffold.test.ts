import { describe, expect, it } from "vitest"
import * as sdk from "@zepay/sdk"

describe("@zepay/sdk", () => {
  it("resolves through the package exports map", () => {
    expect(sdk).toBeTypeOf("object")
  })
})
