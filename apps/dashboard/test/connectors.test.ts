// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import {
  ConnectorsPageMessage,
  ConnectorsPageNoDeps,
  TestConnectorAccount
} from "../src/pages/connectors/ConnectorsPage.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

it.effect("lists accounts with their routing volume and tests one", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, {})
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.expect(Locator.text("4 accounts")).toExist()
    s.expect(Locator.text("Stripe · NG cards")).toExist()
    // Volume and authorization rate come from the analytics overview.
    s.expect(Locator.text("60.0%")).toExist()
    s.expect(Locator.text("disabled")).toExist()

    s.click(HtmlLocator.role("button", { name: "Test Stripe · NG cards" }))
      .expectExact(TestConnectorAccount)
      .resolve(
        TestConnectorAccount,
        ConnectorsPageMessage.CompletedTestAccount({
          id: mockAccountIds.stripe,
          ok: true,
          latencyMs: 240
        })
      )
    s.expect(Locator.text("reachable · 240 ms")).toExist()
  }))
