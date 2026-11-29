// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Checkbox, CheckboxEvents } from "@zepay/ui"
import {
  CreateWebhookEndpoint,
  WebhooksPageMessage,
  WebhooksPageNoDeps
} from "../src/pages/webhooks/WebhooksPage.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

it.effect("lists endpoints, then creates one and shows its signing secret", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
    s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)
    s.expect(Locator.text("2 endpoints")).toExist()
    s.expect(Locator.text("https://merchant.example/webhooks/zepay")).toExist()
    s.expect(Locator.text("payment.succeeded")).toExist()

    // Unchecking refunds leaves two events, so the request carries them both.
    s.childEmit(Checkbox, "payment.refunded", CheckboxEvents.Toggled({ checked: true }))
    s.type(HtmlLocator.label("Endpoint address"), "https://new.example/hooks")
      .click(HtmlLocator.role("button", { name: "Create endpoint" }))
      .expectExact(CreateWebhookEndpoint)
      .resolve(
        CreateWebhookEndpoint,
        WebhooksPageMessage.CompletedCreateEndpoint({ secret: "whsec_test_123" })
      )
    s.expect(Locator.text("whsec_test_123")).toExist()
    s.expect(Locator.text("Endpoint created. Copy the signing secret now.")).toExist()
  }))
