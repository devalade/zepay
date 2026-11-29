// @vitest-environment happy-dom
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { SecretField, SecretFieldEvents } from "@zepay/ui"
import { KeysPageNoDeps } from "../src/pages/keys/KeysPage.ts"

it.effect("proves the connection and checks a key's shape", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("health", { ok: true, version: "mock" })
    s.expect(Locator.text("reachable")).toExist()
    s.expect(Locator.text("mock")).toExist()
    // The page is honest about the missing route instead of inventing keys.
    s.expect(Locator.text("Key management")).toExist()

    s.childEmit(SecretField, "candidate", SecretFieldEvents.Updated({ value: "sk_live_not_a_zepay_key" }))
    s.expect(Locator.text("Not a Zepay key id")).toExist()

    s.childEmit(SecretField, "candidate", SecretFieldEvents.Updated({ value: "key_01J00000000000000000000000" }))
    s.expect(Locator.text("Valid shape: key_ plus a 26-character Crockford ULID")).toExist()
  }))
