// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { SecretField, SecretFieldEvents, SelectField, SelectFieldEvents } from "@zepay/ui"
import { Effect } from "effect"
import {
  AddConnectorAccount,
  ConnectorsPageMessage,
  ConnectorsPageNoDeps,
  TestConnectorAccount
} from "../src/pages/connectors/ConnectorsPage.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

it.effect("lists accounts with their routing volume and tests one", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.expect(Locator.text("Accounts")).toExist()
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
