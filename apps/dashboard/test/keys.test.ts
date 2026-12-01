// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { RequestFailed } from "@zepay/sdk"
import { Effect } from "effect"
import { mockSeed } from "../src/sdk/Mock.ts"
import {
  CreateApiKey,
  KeysPageMessage,
  KeysPageNoDeps,
  RevokeApiKey
} from "../src/pages/keys/KeysPage.ts"

const seed = mockSeed()
const testSecret = seed.keyPage.data.find((key) => key.kind === "secret" && key.mode === "test")

it.effect("lists keys and keeps live keys operator-issued", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", seed.keyPage)

    s.expect(Locator.text("Live keys are enabled by Zepay.")).toExist()
    s.expect(Locator.text("Secret key")).toExist()
    s.expect(Locator.text("Publishable key")).toExist()
    s.expect(Locator.text("Live")).toExist()
    s.expect(HtmlLocator.role("button", { name: "New test key" })).toExist()
    // Every live key is listed, but there is no way to mint one from here.
    s.expect(HtmlLocator.role("button", { name: "New live key" })).toBeAbsent()
    // The developer leftovers are gone: the page is the keys table and its action.
    s.expect(Locator.text("Connection")).toBeAbsent()
    s.expect(Locator.text("Check a key")).toBeAbsent()
  }))

it.effect("creates a test key and shows it once", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", seed.keyPage)

    // The page carries a list and its action, never a key form of its own.
    s.expect(Locator.text("Test keys do not move money. Use them while you build.")).toBeAbsent()
    s.click(HtmlLocator.role("button", { name: "New test key" }))
    s.expect(Locator.text("Test keys do not move money. Use them while you build.")).toExist()
    s.click(HtmlLocator.role("button", { name: "Create key" }))
      .expectExact(CreateApiKey.make({ kind: "secret" }))
      .resolve(CreateApiKey, KeysPageMessage.CompletedCreateKey({ plaintext: "sk_test_shown_once" }))

    s.expect(Locator.text("Copy it now. It will not be shown again.")).toExist()
    s.expect(Locator.text("sk_test_shown_once")).toExist()
    s.click(HtmlLocator.role("button", { name: "Done" }))
    s.expect(Locator.text("sk_test_shown_once")).toBeAbsent()
    s.expect(Locator.text("Test key created.")).toExist()
  }))

it.effect("keeps the picked key type when the create fails and asks before discarding it", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", seed.keyPage)

    s.click(HtmlLocator.role("button", { name: "New test key" }))
    s.click(HtmlLocator.role("button", { name: "Publishable" }))
    s.click(HtmlLocator.role("button", { name: "Create key" }))
      .expectExact(CreateApiKey.make({ kind: "publishable" }))
      .resolve(
        CreateApiKey,
        KeysPageMessage.FailedCreateKey({
          failure: new RequestFailed({ reason: "transport", message: "The transport gave up." })
        })
      )

    // The error sits in the sheet, over the key type that is still picked.
    s.expect(HtmlLocator.role("alert")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Create key" })).toExist()

    s.click(HtmlLocator.role("button", { name: "Cancel" }))
    s.expect(Locator.text("Discard this key?", { exact: true })).toExist()
    s.click(HtmlLocator.role("button", { name: "Discard" }))
    s.expect(HtmlLocator.role("button", { name: "Create key" })).toBeAbsent()
  }))

it.effect("revokes a key from its row", () =>
  Effect.gen(function* () {
    if (testSecret === undefined) {
      throw new Error("the demo seed has no test secret key")
    }
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", {
      data: [testSecret],
      hasMore: false
    })

    s.click(HtmlLocator.role("button", { name: "Revoke" }))
      .expectExact(RevokeApiKey.make({ id: testSecret.id }))
      .resolve(RevokeApiKey, KeysPageMessage.CompletedRevokeKey())

    s.expect(Locator.text("Key revoked.")).toExist()
  }))
