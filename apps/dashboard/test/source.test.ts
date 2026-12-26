import { expect, it } from "@effect/vitest"
import type { MerchantProfile } from "@zepay/api-spec"
import { MerchantId } from "@zepay/domain"
import { Schema } from "effect"
import { liveSource, withMock } from "../src/sdk/source.ts"

const profile: MerchantProfile = {
  named: true,
  id: Schema.decodeSync(MerchantId)("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
  name: "Ogunlesi & Sons Trading Company",
  country: "NG",
  mode: "live"
}

it("takes the console's merchant name and mode from the API profile", () => {
  const source = liveSource("https://api.zepay.test", "sk_live_0123456789abcdef", profile, "sk_live_…cdef")

  expect(source.merchant).toBe("Ogunlesi & Sons Trading Company")
  expect(source.mode).toBe("live")
  expect(source.label).toBe("Live · api.zepay.test")
})

it("adds mock=1 to a demo address, before any hash", () => {
  expect(withMock("/payments")).toBe("/payments?mock=1")
  expect(withMock("/payments?group=failed")).toBe("/payments?group=failed&mock=1")
  expect(withMock("/payments?mock=1&group=failed")).toBe("/payments?mock=1&group=failed")
  expect(withMock("/connectors#add-provider")).toBe("/connectors?mock=1#add-provider")
  expect(withMock("/payments?group=failed#top")).toBe("/payments?group=failed&mock=1#top")
})
