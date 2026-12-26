// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Dialog, DialogEvents } from "@effect/ui-kit"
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

const liveKey = seed.keyPage.data.find((key) => key.mode === "live")

const revokeScene = (key: typeof testSecret) =>
  Effect.gen(function* () {
    if (key === undefined) {
      throw new Error("the demo seed is missing a key")
    }
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", { data: [key], hasMore: false })
    s.click(HtmlLocator.role("button", { name: "Revoke" }))
    return s
  })

it.effect("revokes a key from its row only once confirmed", () =>
  Effect.gen(function* () {
    const s = yield* revokeScene(testSecret)
    if (testSecret === undefined) {
      return
    }
    s.expect(Locator.text(`Revoke test secret key ${testSecret.prefix}…?`, { exact: true })).toExist()
    s.expect(Locator.text("Test calls using it stop and it cannot be restored.")).toExist()

    s.click(HtmlLocator.role("button", { name: "Revoke key" }))
      .expectExact(RevokeApiKey.make({ id: testSecret.id }))
    s.expect(HtmlLocator.role("button", { name: "Revoke key" })).toBeAbsent()
    s.resolve(RevokeApiKey, KeysPageMessage.CompletedRevokeKey())

    s.expect(Locator.text("Key revoked.")).toExist()
  }))

// A scene that ends with an unsettled command fails, so these run none.
it.effect("keeps the key when the revoke is called off", () =>
  Effect.gen(function* () {
    const s = yield* revokeScene(liveKey)
    s.expect(Locator.text("Live payments using it stop at once and it cannot be restored.")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Keep key" })).toExist()
    // "Keep key" closes the dialog, which the kit dialog reports as a close request.
    s.childEmit(Dialog, "revoke-key", DialogEvents.RequestedClose({ reason: "close-press" }))
    s.expect(HtmlLocator.role("button", { name: "Revoke key" })).toBeAbsent()
  }))
