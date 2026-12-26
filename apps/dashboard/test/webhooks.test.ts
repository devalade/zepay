// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Dialog, DialogEvents } from "@effect/ui-kit"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Checkbox, CheckboxEvents, RevealError } from "@zepay/ui"
import {
  CreateWebhookEndpoint,
  LoadWebhookEndpoint,
  WebhooksPageMessage,
  WebhooksPageNoDeps
} from "../src/pages/webhooks/WebhooksPage.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const firstEndpoint = seed.endpoints[0]

if (firstEndpoint === undefined) {
  throw new Error("the mock seed must carry a webhook endpoint")
}

it.effect("lists endpoints, then creates one and shows its signing secret once", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
    s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)
    s.expect(Locator.text("Endpoints")).toExist()
    s.expect(Locator.text("https://merchant.example/webhooks/zepay")).toExist()
    s.expect(Locator.text("3 events")).toExist()

    s.click(HtmlLocator.role("button", { name: "Add endpoint" }))
    s.expect(Locator.text("Choose the events this endpoint receives")).toExist()
    s.childEmit(Checkbox, "payment.refunded", CheckboxEvents.Toggled({ checked: true }))
    s.type(HtmlLocator.label("Endpoint address"), "https://new.example/hooks")
      .click(HtmlLocator.role("button", { name: "Create endpoint" }))
      .expectExact(CreateWebhookEndpoint)
      .resolve(
        CreateWebhookEndpoint,
        WebhooksPageMessage.CreatedEndpoint({ secret: "whsec_test_shown_once" })
      )
    s.expect(Locator.text("whsec_test_shown_once")).toExist()
    s.expect(Locator.text("Shown once. Store it now.")).toExist()
  }))

it.effect("opens an endpoint sheet with its deliveries and expands a failed one", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
    s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)

    s.click(Locator.text("https://merchant.example/webhooks/zepay"))
      .expectExact(LoadWebhookEndpoint)
      .resolve(
        LoadWebhookEndpoint,
        WebhooksPageMessage.LoadedEndpoint({
          endpoint: firstEndpoint,
          deliveries: seed.deliveries
        })
      )

    s.expect(HtmlLocator.role("tab", { name: "Deliveries" })).toHaveAttribute("aria-selected", "true")
    s.expect(HtmlLocator.role("button", { name: "Send test event" })).toExist()
    s.expect(HtmlLocator.label("Endpoint address")).toBeAbsent()
    s.expect(Locator.text("500")).toExist()
    s.click(Locator.text("500"))
    s.expect(Locator.text("Internal Server Error")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Replay" })).toExist()
  }))

it.effect("moves the event feed to its own tab", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
    s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)

    s.click(HtmlLocator.role("tab", { name: "Events" }))
    s.expect(Locator.text("payment_captured")).toExist()
  }))

const createButton = HtmlLocator.role("button", { name: "Create endpoint" })

const openCreate = Effect.gen(function*() {
  const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
  s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)
  s.click(HtmlLocator.role("button", { name: "Add endpoint" }))
  return s
})

it.effect("refuses an address that is not a web address before any request", () =>
  Effect.gen(function*() {
    const s = yield* openCreate
    s.click(createButton)
    s.expectMount(RevealError({}))
    s.expect(Locator.text("Add an endpoint address.")).toExist()
    s.type(HtmlLocator.label("Endpoint address"), "shop.example/hooks")
    s.click(createButton)
    s.expectMount(RevealError({}))
    s.expect(Locator.text("Enter a full address, such as https://shop.example/webhooks.")).toExist()
  }))

it.effect("creates one endpoint, even after the sheet is closed and reopened", () =>
  Effect.gen(function*() {
    const s = yield* openCreate
    s.type(HtmlLocator.label("Endpoint address"), "https://new.example/hooks")
    s.click(createButton)
    s.expect(createButton).toBeDisabled()
    s.keepPending(CreateWebhookEndpoint)
    s.childEmit(Dialog, "create-endpoint", DialogEvents.RequestedClose({ reason: "close-press" }))
    s.click(HtmlLocator.role("button", { name: "Add endpoint" }))
    s.type(HtmlLocator.label("Endpoint address"), "https://new.example/hooks")
    s.expect(createButton).toBeDisabled()
    s.expectExact(CreateWebhookEndpoint)
      .resolve(CreateWebhookEndpoint, WebhooksPageMessage.CreatedEndpoint({ secret: "whsec_once" }))
    s.expect(Locator.text("whsec_once")).toExist()
  }))
