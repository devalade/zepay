// @vitest-environment happy-dom
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { KeysPageNoDeps } from "../src/pages/keys/KeysPage.ts"

it.effect("proves the connection and checks a key's shape", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("health", { ok: true, version: "mock" })
    s.expect(Locator.text("reachable")).toExist()
    s.expect(Locator.text("mock")).toExist()
    // The page is honest about the missing route instead of inventing keys.
    s.expect(Locator.text("Keys this console cannot list")).toExist()

    // A password field has no ARIA textbox role, so locate it by its label.
    const field = Locator.attr("aria-label", "API key to check")
    s.type(field, "sk_live_not_a_zepay_key")
    s.expect(
      Locator.text("Not a Zepay key id. A key id is key_ and a 26-character Crockford ULID.")
    ).toExist()

    s.type(field, "key_01J00000000000000000000000")
    s.expect(Locator.text("Valid shape: key_ followed by a 26-character Crockford ULID.")).toExist()
  }))
