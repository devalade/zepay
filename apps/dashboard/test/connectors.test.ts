// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { SecretField, SecretFieldEvents, SelectField, SelectFieldEvents } from "@zepay/ui"
import { Effect, Layer } from "effect"
import {
  AddConnectorAccount,
  ConnectorsPage,
  ConnectorsPageMessage,
  ConnectorsPageNoDeps,
  SaveConnectorFeeSchedule,
  TestConnectorAccount
} from "../src/pages/connectors/ConnectorsPage.ts"
import { formatRate } from "../src/domain/money.ts"
import { layerMock, mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const playLayers = Layer.mergeAll(TestHost.layer(), layerMock)

it.effect("lists accounts with their routing volume and tests one", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.expect(Locator.text("Accounts")).toExist()
    s.expect(Locator.text("Stripe · NG cards")).toExist()
    // Volume and authorization rate come from the analytics overview.
    const stripe = seed.overview.byConnector.find(
      (row) => row.connectorAccountId === mockAccountIds.stripe
    )
    if (stripe === undefined) {
      throw new Error("the mock overview must carry the Stripe account")
    }
    s.expect(Locator.text(formatRate(stripe.authorizationRate))).toExist()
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

it.effect("saves a fee schedule from the account row detail", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.click(HtmlLocator.role("button", { name: "Fee schedule for Sandbox simulator" }))
    s.type(HtmlLocator.label("Rate (%)"), "1.5")
    s.type(HtmlLocator.label("Fixed amount"), "100")
    s.click(HtmlLocator.role("button", { name: "Save fee schedule" }))
      .expectExact(SaveConnectorFeeSchedule)
      .resolve(SaveConnectorFeeSchedule, ConnectorsPageMessage.CompletedSaveFee())
    s.expect(Locator.text("Fee schedule saved.")).toExist()
  }))

it.effect("sends the sandbox host for a FedaPay account in test mode", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.childEmit(SelectField, "connector", SelectFieldEvents.Picked({ value: "fedapay" }))
    s.childEmit(SecretField, "api-key", SecretFieldEvents.Updated({ value: "sk_sandbox_fedapay" }))
    s.childEmit(SecretField, "webhook-secret", SecretFieldEvents.Updated({ value: "whsec_fedapay" }))
    s.click(HtmlLocator.role("button", { name: "Add account" })).expectExact(
      AddConnectorAccount.make({
        account: {
          connector: "fedapay",
          credentials: {
            secretKey: "sk_sandbox_fedapay",
            webhookSecret: "whsec_fedapay",
            baseUrl: "https://sandbox-api.fedapay.com/v1"
          }
        }
      })
    ).resolve(AddConnectorAccount, ConnectorsPageMessage.CompletedAddAccount())
  }))

it.effect("leaves the host to the adapter for a FedaPay account in live mode", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "live" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.childEmit(SelectField, "connector", SelectFieldEvents.Picked({ value: "fedapay" }))
    s.childEmit(SecretField, "api-key", SecretFieldEvents.Updated({ value: "sk_live_fedapay" }))
    s.childEmit(SecretField, "webhook-secret", SecretFieldEvents.Updated({ value: "whsec_fedapay" }))
    s.click(HtmlLocator.role("button", { name: "Add account" })).expectExact(
      AddConnectorAccount.make({
        account: {
          connector: "fedapay",
          credentials: { secretKey: "sk_live_fedapay", webhookSecret: "whsec_fedapay" }
        }
      })
    ).resolve(AddConnectorAccount, ConnectorsPageMessage.CompletedAddAccount())
  }))

it.effect("shows one credential field for pawaPay, which has no webhook secret", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(ConnectorsPage, { mode: "test" })
    yield* play.click(HtmlLocator.role("combobox"))
    yield* play.click(HtmlLocator.role("option", { name: "pawaPay" }))
    yield* play.expect(HtmlLocator.role("switch", { name: "Sandbox account" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    yield* play.expect(HtmlLocator.label("API token")).toExist()
    yield* play.expect(HtmlLocator.label("Webhook secret")).toBeAbsent()
  }).pipe(Effect.provide(playLayers)))
