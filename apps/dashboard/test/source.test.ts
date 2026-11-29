import { expect, it } from "@effect/vitest"
import type { MerchantProfile } from "@zepay/api-spec"
import { MerchantId } from "@zepay/domain"
import { Schema } from "effect"
import { liveSource } from "../src/sdk/source.ts"

const profile: MerchantProfile = {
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
