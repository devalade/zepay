// @vitest-environment happy-dom
import { ConnectorAccountId } from "@zepay/domain"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { SecretField, SecretFieldEvents } from "@zepay/ui"
import { Effect, Layer, Schema } from "effect"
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

it.effect("shows one card per provider with its connection status", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.expect(HtmlLocator.role("button", { name: "Stripe, Connected" })).toExist()
    s.expect(HtmlLocator.role("button", { name: "pawaPay, Connected" })).toExist()
    s.expect(HtmlLocator.role("button", { name: "PayPlus Africa, Disabled" })).toExist()
    s.expect(HtmlLocator.role("button", { name: "Adyen, Not connected" })).toExist()
  }))

it.effect("opens a provider's accounts and tests one from the sheet", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.click(HtmlLocator.role("button", { name: "Stripe, Connected" }))
    s.expect(Locator.text("Stripe · NG cards")).toExist()
    s.expect(Locator.text("Payments")).toExist()
    const stripe = seed.overview.byConnector.find(
      (row) => row.connectorAccountId === mockAccountIds.stripe
    )
    if (stripe === undefined) {
      throw new Error("the mock overview must carry the Stripe account")
    }
    s.expect(Locator.text(formatRate(stripe.authorizationRate))).toExist()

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

it.effect("adds an account from a provider sheet and the card turns connected", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.click(HtmlLocator.role("button", { name: "Adyen, Not connected" }))
    s.expect(HtmlLocator.label("Merchant account")).toExist()

    s.type(HtmlLocator.label("Merchant account"), "ZepayEU")
    s.childEmit(SecretField, "webhook-secret", SecretFieldEvents.Updated({ value: "AQE_ad_hmac" }))
    s.childEmit(SecretField, "api-key", SecretFieldEvents.Updated({ value: "AQE_ad_api_key" }))
    s.click(HtmlLocator.role("button", { name: "Add account" }))
      .expectExact(
        AddConnectorAccount.make({
          account: {
            connector: "adyen",
            credentials: {
              apiKey: "AQE_ad_api_key",
              merchantAccount: "ZepayEU",
              hmacKey: "AQE_ad_hmac"
            }
          }
        })
      )
      .resolve(AddConnectorAccount, ConnectorsPageMessage.CompletedAddAccount())
    s.expect(Locator.text("Provider account added.")).toExist()

    const first = seed.accountPage.data[0]
    if (first === undefined) {
      throw new Error("the mock must seed at least one provider account")
    }
    s.loaded("connectors", {
      data: [
        ...seed.accountPage.data,
        {
          id: Schema.decodeSync(ConnectorAccountId)("ca_01J00000000000000000000099"),
          connector: "adyen",
          label: "Adyen · EU cards",
          status: "enabled",
          createdAt: first.createdAt,
          updatedAt: first.updatedAt
        }
      ],
      hasMore: false
    })
    s.expect(HtmlLocator.role("button", { name: "Adyen, Connected" })).toExist()
    s.expect(Locator.text("Adyen · EU cards")).toExist()
  }))

it.effect("saves a fee schedule from the account inside the sheet", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.click(HtmlLocator.role("button", { name: "Simulator, Connected" }))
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
    s.click(HtmlLocator.role("button", { name: "FedaPay, Connected" }))
    s.click(HtmlLocator.role("button", { name: "Add account" }))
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
    s.click(HtmlLocator.role("button", { name: "FedaPay, Connected" }))
    s.click(HtmlLocator.role("button", { name: "Add account" }))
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
    yield* play.click(HtmlLocator.role("button", { name: "pawaPay, Connected" }))
    yield* play.click(HtmlLocator.role("button", { name: "Add account" }))
    yield* play.expect(HtmlLocator.role("switch", { name: "Sandbox account" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    yield* play.expect(HtmlLocator.label("API token")).toExist()
    yield* play.expect(HtmlLocator.label("Webhook secret")).toBeAbsent()
  }).pipe(Effect.provide(playLayers)))

it.effect("adds one account, even after the form is closed and reopened", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.click(HtmlLocator.role("button", { name: "pawaPay, Connected" }))
    s.click(HtmlLocator.role("button", { name: "Add account" }))
    s.childEmit(SecretField, "api-key", SecretFieldEvents.Updated({ value: "pawapay_token" }))
    const add = HtmlLocator.role("button", { name: "Add account" })
    s.click(add)
    s.expect(add).toBeDisabled()
    s.keepPending(AddConnectorAccount)
    s.click(HtmlLocator.role("button", { name: "Cancel" }))
    s.click(add)
    s.childEmit(SecretField, "api-key", SecretFieldEvents.Updated({ value: "pawapay_token" }))
    s.expect(add).toBeDisabled()
    s.expectExact(AddConnectorAccount)
      .resolve(AddConnectorAccount, ConnectorsPageMessage.CompletedAddAccount())
  }))
