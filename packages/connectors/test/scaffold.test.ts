import { describe, expect, it } from "vitest"
import * as connectors from "@zepay/connectors"

describe("@zepay/connectors", () => {
  it("resolves through the package exports map", () => {
    expect(connectors).toBeTypeOf("object")
  })
})
