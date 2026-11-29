import { expect, it } from "@effect/vitest"
import type { Layer } from "effect"
import { liveGatewayLayer } from "../src/api/live.ts"
import type { CheckoutGateway } from "../src/api/Gateway.ts"

// The page no longer checks a build-time key: every read and write goes through
// the session, so a gateway can be built from a base URL alone.
it("builds a gateway with no key at all", () => {
  const layer: Layer.Layer<CheckoutGateway> = liveGatewayLayer({ baseUrl: "https://api.zepay.test" })
  expect(layer).toBeDefined()
})
