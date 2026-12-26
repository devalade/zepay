import { describe, expect, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAccountId,
  ConnectorError,
  CurrencyCode,
  PayoutId,
  PaymentId,
  RefundId,
  TokenId,
  makeMoney
} from "@zepay/domain"
import type { PaymentMethod, Recipient } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import type { ConnectorDefinition } from "../src/definition.ts"
import { credentialFieldsOf, credentialSchemaOf, hasSandbox, missingFieldsOf, modeProblemOf, placedIn } from "../src/definition.ts"
import { connectorKinds, definitionOf, definitions, definitionsByKind, kindSchemaOf } from "../src/definitions.ts"
import { stripeDefinition } from "../src/stripe/index.ts"
import { paystackDefinition } from "../src/paystack/index.ts"
import { flutterwaveDefinition } from "../src/flutterwave/index.ts"
import { checkoutDefinition } from "../src/checkout/index.ts"
import { payplusDefinition } from "../src/payplus/index.ts"
import { adyenDefinition } from "../src/adyen/index.ts"
import { simulatorDefinition } from "../src/simulator/index.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockRoute } from "../src/testkit/http.ts"

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const payoutId = Schema.decodeSync(PayoutId)("po_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const recipient: Recipient = {
  phoneNumber: "22990000000",
  network: "mtn",
  country: "BJ"
}

/** Fields whose value has a shape the provider's adapter checks. */
const shapedCredentials = new Map([
  ["clientId", "cli_vkuhvk4vjn2edkps7dfsq6emqm"],
  ["urlPrefix", "1797a841fbb37ca7-AdyenDemo"]
])

const credentialsOf = (definition: ConnectorDefinition): Readonly<Record<string, string>> =>
  Object.fromEntries(
    credentialFieldsOf(definition).map((field) => [field.name, shapedCredentials.get(field.name) ?? `test-${field.name}`])
  )

const paymentMethodOf = (definition: ConnectorDefinition): PaymentMethod => {
  const method = definition.capabilities.methods[0]
  switch (method) {
    case "card":
      return { _tag: "card", token }
    case "mobile_money":
      return { _tag: "mobile_money", provider: "mtn", phoneNumber: "22990000000" }
    case "bank_transfer":
      return { _tag: "bank_transfer" }
    case "wallet_redirect":
      return { _tag: "wallet_redirect", provider: "mtn" }
    default:
      return { _tag: "card", token }
  }
}

const amountOf = (definition: ConnectorDefinition) =>
  makeMoney(1000n, definition.capabilities.currencies[0] ?? "XOF")

const errorRoutes: ReadonlyArray<MockRoute> = ["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => ({
  method,
  url: /.*/u,
  responses: Array.from({ length: 20 }, () => ({ status: 500, body: "{}" }))
}))

type Call = (
  connector: ConnectorShape
) => Effect.Effect<unknown, ConnectorError, HttpClient.HttpClient>

const callsOf = (
  definition: ConnectorDefinition,
  connector: ConnectorShape
): ReadonlyArray<readonly [string, Call]> => {
  const amount = amountOf(definition)
  const reference = connectorReference("test-reference")
  const paymentMethod = paymentMethodOf(definition)
  const payoutRequest = {
    payoutId,
    connectorAccountId,
    amount,
    recipient,
    idempotencyKey: "conformance"
  }
  const calls: Array<readonly [string, Call]> = [
    [
      "authorize",
      (target) =>
        target.authorize({
          paymentId,
          connectorAccountId,
          amount,
          captureMode: "automatic",
          paymentMethod,
          idempotencyKey: "conformance",
          metadata: {}
        })
    ],
    [
      "capture",
      (target) =>
        target.capture({ paymentId, reference, amount, idempotencyKey: "conformance" })
    ],
    [
      "void",
      (target) => target.void({ paymentId, reference, idempotencyKey: "conformance" })
    ],
    [
      "refund",
      (target) =>
        target.refund({ paymentId, refundId, reference, amount, idempotencyKey: "conformance" })
    ],
    ["sync", (target) => target.sync({ reference })],
    [
      "syncRefund",
      (target) =>
        target.syncRefund({ refundId, reference, refundReference: "test-refund" })
    ],
    ["verifyWebhook", (target) => target.verifyWebhook({ rawBody: "{}", headers: {} })],
    ["parseWebhook", (target) => target.parseWebhook({ rawBody: "{}", headers: {} })]
  ]
  const payout = connector.payout
  const syncPayout = connector.syncPayout
  const payoutCalls: ReadonlyArray<readonly [string, Call]> =
    payout === undefined
      ? []
      : syncPayout === undefined
        ? [["payout", () => payout(payoutRequest)]]
        : [
            ["payout", () => payout(payoutRequest)],
            ["syncPayout", () => syncPayout({ ...payoutRequest, reference })]
          ]
  const listTransactions = connector.listTransactions
  const historyCalls: ReadonlyArray<readonly [string, Call]> =
    listTransactions === undefined
      ? []
      : [["listTransactions", () => listTransactions({ from: "2026-11-01", to: "2026-11-02" })]]
  const keyCalls: ReadonlyArray<readonly [string, Call]> = Option.match(connector.checkKeys, {
    onNone: () => [],
    onSome: (check) => [["checkKeys", () => check]]
  })
  return [...calls, ...payoutCalls, ...historyCalls, ...keyCalls]
}

const withConnector = (
  definition: ConnectorDefinition
): Effect.Effect<ConnectorShape, never> =>
  Effect.orDie(definition.make(credentialsOf(definition)))

const wrongSignatureHeaders = {
  "stripe-signature": "t=1,v1=wrong",
  "cko-signature": "wrong",
  "x-fedapay-signature": "t=1,s=wrong",
  "x-feexpay-signature": "v1=wrong",
  "x-kkiapay-secret": "wrong",
  "verif-hash": "wrong",
  "x-simulator-signature": "wrong",
  signature: "wrong",
  "signature-input": "wrong",
  "content-digest": "sha-512=:wrong:",
  authorization: "Bearer wrong"
} satisfies Readonly<Record<string, string>>

describe("connector conformance", () => {
  it("has unique kinds and non-empty labels", () => {
    const kinds = definitions.map((definition) => definition.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toEqual([...connectorKinds])
    for (const definition of definitions) {
      expect(definition.label.length).toBeGreaterThan(0)
      expect(definition.logo.length).toBeGreaterThan(0)
      expect(definition.capabilities.connector).toBe(definition.kind)
    }
  })

  it("declares credential fields that match the credentials schema", () => {
    for (const definition of definitions) {
      const names = credentialFieldsOf(definition).map((field) => field.name)
      expect(names).toEqual(Object.keys(definition.credentials.fields))
      expect(new Set(names).size).toBe(names.length)
    }
  })

  it("lists at least one method, currency and country", () => {
    for (const definition of definitions) {
      expect(definition.capabilities.methods.length).toBeGreaterThan(0)
      expect(definition.capabilities.currencies.length).toBeGreaterThan(0)
      expect(definition.capabilities.countries.length).toBeGreaterThan(0)
    }
  })

  it("names the wallets it can pay only when it can pay out, all in countries it covers", () => {
    const list: ReadonlyArray<ConnectorDefinition> = definitions
    for (const definition of list) {
      const { payouts } = definition.capabilities
      const wallets = definition.payoutWallets ?? []
      expect(wallets.length > 0, definition.kind).toBe(payouts !== undefined)
      expect(
        wallets.filter((wallet) => payouts?.countries.some((country) => country === wallet.country) !== true),
        definition.kind
      ).toEqual([])
    }
  })

  it("puts an account on the host of its mode, whatever host was sent", () => {
    const all: ReadonlyArray<ConnectorDefinition> = definitions
    for (const definition of all) {
      const sent = { secretKey: "key", baseUrl: "https://elsewhere.example" }
      expect(placedIn(definition, sent, "live"), definition.kind).toEqual({ secretKey: "key" })
      expect(placedIn(definition, sent, "test")["baseUrl"], definition.kind).toBe(definition.sandboxBaseUrl)
    }
  })

  it("keeps sandbox keys out of live, live keys out of test, and a provider with no sandbox out of test", () => {
    const pairs = [
      [stripeDefinition, "sk_test_1", "sk_live_1"],
      [stripeDefinition, "rk_test_1", "rk_live_1"],
      [paystackDefinition, "sk_test_1", "sk_live_1"],
      [flutterwaveDefinition, "FLWSECK_TEST-1", "FLWSECK-1"],
      [checkoutDefinition, "sk_sbox_1", "sk_1"]
    ] as const
    for (const [definition, test, live] of pairs) {
      expect(modeProblemOf(definition, { secretKey: test }, "test"), test).toBeUndefined()
      expect(modeProblemOf(definition, { secretKey: live }, "live"), live).toBeUndefined()
      expect(modeProblemOf(definition, { secretKey: test }, "live"), test).toContain("sandbox keys, and you are in live")
      expect(modeProblemOf(definition, { secretKey: live }, "test"), live).toContain("live " + definition.label)
    }
    expect(modeProblemOf(payplusDefinition, {}, "test")).toContain("no sandbox")
    expect(modeProblemOf(payplusDefinition, {}, "live")).toBeUndefined()
    expect(modeProblemOf(simulatorDefinition, {}, "live")).toContain("test only")
  })

  it("asks for a live-only field in live and not in test", () => {
    const keys = { apiKey: "key", merchantAccount: "Shop", hmacKey: "00" }
    expect(missingFieldsOf(adyenDefinition, keys, "test")).toEqual([])
    expect(missingFieldsOf(adyenDefinition, keys, "live").map((field) => field.name)).toEqual(["urlPrefix"])
  })

  it("fails a wrong or empty webhook signature with a ConnectorError unless the style is none", () =>
    Effect.gen(function*() {
      for (const definition of definitions) {
        if (definition.capabilities.webhook === "none") {
          continue
        }
        const connector = yield* withConnector(definition)
        for (const headers of [{}, wrongSignatureHeaders]) {
          const mock = yield* makeMockHttpClient(errorRoutes)
          const result = yield* Effect.result(
            connector.verifyWebhook({ rawBody: "{}", headers }).pipe(Effect.provide(mock.layer))
          )
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure") {
            expect(Schema.is(ConnectorError)(result.failure)).toBe(true)
          }
        }
      }
    }))

  it("fails only with a ConnectorError when every adapter call meets a 500", () =>
    Effect.gen(function*() {
      for (const definition of definitions) {
        const connector = yield* withConnector(definition)
        for (const [name, call] of callsOf(definition, connector)) {
          const mock = yield* makeMockHttpClient(errorRoutes)
          const result = yield* Effect.result(call(connector).pipe(Effect.provide(mock.layer)))
          if (result._tag === "Failure") {
            expect(Schema.is(ConnectorError)(result.failure), `${definition.kind}.${name}`).toBe(true)
          } else {
            // The simulator answers from memory; every provider that reaches the
            // network must surface the 500 as a tagged ConnectorError.
            expect(definition.kind, `${definition.kind}.${name} reached the network`).toBe("simulator")
          }
        }
      }
    }))
})

// The providers that document no authenticated read that moves no money. Adding
// one here needs the search written down in docs/providers.md.
const uncheckable = new Set(["kkiapay", "payplus"])

const answering = (status: number): ReadonlyArray<MockRoute> =>
  ["GET", "POST"].map((method) => ({ method, url: /.*/u, responses: [{ status, body: "{}" }] }))

describe("key checks", () => {
  it("is declared by every definition, as a check or as none", () =>
    Effect.gen(function*() {
      for (const definition of definitions) {
        const connector = yield* withConnector(definition)
        expect(Option.isNone(connector.checkKeys), definition.kind).toBe(uncheckable.has(definition.kind))
      }
    }))

  it("asks once with the merchant's key, and tells an accepted key from a refused one", () =>
    Effect.gen(function*() {
      for (const definition of definitions) {
        const connector = yield* withConnector(definition)
        if (definition.kind === "simulator" || Option.isNone(connector.checkKeys)) {
          continue
        }
        const accepted = yield* makeMockHttpClient(answering(200))
        yield* connector.checkKeys.value.pipe(Effect.provide(accepted.layer))
        const received = yield* accepted.received
        expect(received.length, definition.kind).toBe(1)
        expect(Object.values(received[0]?.headers ?? {}).join(" "), definition.kind).toContain("test-")

        for (const status of [401, 403]) {
          const refused = yield* makeMockHttpClient(answering(status))
          const result = yield* Effect.result(connector.checkKeys.value.pipe(Effect.provide(refused.layer)))
          expect(result._tag === "Failure" && result.failure._tag, `${definition.kind} ${status}`).toBe(
            "ConnectorAuthFailed"
          )
        }
      }
    }))

  it("always passes on the simulator", () =>
    Effect.gen(function*() {
      const simulator = definitionOf("simulator")
      expect(simulator).toBeDefined()
      if (simulator === undefined) {
        return
      }
      const connector = yield* withConnector(simulator)
      const mock = yield* makeMockHttpClient([])
      expect(Option.isSome(connector.checkKeys)).toBe(true)
      if (Option.isSome(connector.checkKeys)) {
        yield* connector.checkKeys.value.pipe(Effect.provide(mock.layer))
      }
    }))
})

describe("one-line provider wiring", () => {
  const fakeFields = [
    {
      name: "apiKey",
      label: "API key",
      placeholder: "Paste the fake API key",
      secret: true,
      optional: false
    }
  ] as const

  const fakeDefinition: ConnectorDefinition = {
    kind: "fake",
    label: "Fake Pay",
    logo: "fake",
    credentials: credentialSchemaOf(fakeFields),
    credentialFields: fakeFields,
    capabilities: {
      connector: "fake",
      methods: ["card"],
      currencies: [Schema.decodeSync(CurrencyCode)("XOF")],
      countries: [countryCode("BJ")],
      captureModes: ["automatic"],
      webhook: "none",
      partialCapture: false,
      partialRefund: false,
      multipleCapture: false,
      voidAuthorization: false,
      sync: false,
      networkTokens: false
    },
    make: () => Effect.die(new Error("the fake definition is never built"))
  }

  it("appears in the decoded kinds and the form fields from the list alone", () => {
    const list: ReadonlyArray<ConnectorDefinition> = [...definitions, fakeDefinition]
    expect(definitionsByKind(list).get("fake")).toBe(fakeDefinition)
    expect(Schema.is(kindSchemaOf(list))("fake")).toBe(true)
    expect(credentialFieldsOf(fakeDefinition).map((field) => field.label)).toEqual(["API key"])
    expect(hasSandbox(fakeDefinition)).toBe(false)
  })
})
