// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Dialog as KitDialog, DialogEvents } from "@effect/ui-kit"
import { Effect } from "effect"
import { SecretField, SecretFieldEvents } from "@zepay/ui"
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
    s.loaded("health", { ok: true, version: "mock" }).loaded("keys", seed.keyPage)

    s.expect(Locator.text("Live keys are enabled by Zepay.")).toExist()
    s.expect(Locator.text("Secret key")).toExist()
    s.expect(Locator.text("Publishable key")).toExist()
    s.expect(Locator.text("Live")).toExist()
    s.expect(HtmlLocator.role("button", { name: "New test key" })).toExist()
    // Every live key is listed, but there is no way to mint one from here.
    s.expect(HtmlLocator.role("button", { name: "New live key" })).toBeAbsent()
  }))

it.effect("creates a test key and shows it once", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("health", { ok: true, version: "mock" }).loaded("keys", seed.keyPage)

    s.click(HtmlLocator.role("button", { name: "New test key" }))
    s.expect(Locator.text("Test keys do not move money. Use them while you build.")).toExist()
    s.click(HtmlLocator.role("button", { name: "Create key" }))
      .expectExact(CreateApiKey.make({ kind: "secret" }))
      .resolve(CreateApiKey, KeysPageMessage.CompletedCreateKey({ plaintext: "sk_test_shown_once" }))

    s.expect(Locator.text("Copy it now. It will not be shown again.")).toExist()
    s.expect(Locator.text("sk_test_shown_once")).toExist()
    s.childEmit(KitDialog, DialogEvents.RequestedClose({ reason: "close-press" }))
    s.expect(Locator.text("sk_test_shown_once")).toBeAbsent()
  }))

it.effect("revokes a key from its row", () =>
  Effect.gen(function* () {
    if (testSecret === undefined) {
      throw new Error("the demo seed has no test secret key")
    }
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("health", { ok: true, version: "mock" }).loaded("keys", {
      data: [testSecret],
      hasMore: false
    })

    s.click(HtmlLocator.role("button", { name: "Revoke" }))
      .expectExact(RevokeApiKey.make({ id: testSecret.id }))
      .resolve(RevokeApiKey, KeysPageMessage.CompletedRevokeKey())

    s.expect(Locator.text("Key revoked.")).toExist()
  }))

it.effect("still checks a pasted key's shape", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("health", { ok: true, version: "mock" }).loaded("keys", seed.keyPage)

    s.childEmit(SecretField, "candidate", SecretFieldEvents.Updated({ value: "sk_live_not_a_zepay_key" }))
    s.expect(Locator.text("Not a Zepay key id")).toExist()

    s.childEmit(SecretField, "candidate", SecretFieldEvents.Updated({ value: "key_01J00000000000000000000000" }))
    s.expect(Locator.text("Looks like a Zepay key id")).toExist()
  }))
