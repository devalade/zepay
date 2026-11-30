import { it, expect } from "@effect/vitest"
import { Clock, DateTime, Effect, Random, Schema } from "effect"
import type { ConnectorDeclined, ConnectorError } from "@zepay/domain"
import { Connector } from "../src/Connector.ts"
import { connectorReference, WebhookEvent } from "../src/protocol.ts"
import type { NetworkTokenUse, WebhookRequest } from "../src/protocol.ts"
import { outcomeOf } from "../src/simulator/outcomes.ts"
import {
  makeSimulatorLayer,
  signSimulatorWebhook,
  simulatorDefaults,
  simulatorWebhookRequest
} from "../src/simulator/index.ts"
import type { SimulatorConfig } from "../src/simulator/index.ts"
import {
  authorizeRequest,
  card,
  connectorAccountId,
  ngn,
  offlineHttp,
  otherPaymentId,
  paymentId,
  plainToken,
  recordingClock,
  refundId,
  steppingClock,
  threeDsToken,
  timestamp,
  withConnector
} from "./support.ts"

const config = (overrides: Partial<SimulatorConfig>): SimulatorConfig => ({ ...simulatorDefaults, ...overrides })

const declineOf = (error: ConnectorError): ConnectorDeclined | null =>
  error._tag === "ConnectorDeclined" ? error : null

it.effect.each([
  { amount: 10_002n, label: "10002" },
  { amount: 1_000_002n, label: "1000002" },
  { amount: 2n, label: "2" }
])("declines $label minor units with insufficient_funds", ({ amount }) =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) => connector.authorize(authorizeRequest({ amount: ngn(amount) })))
    )
    const declined = declineOf(error)
    expect(declined?.declineCode).toBe("insufficient_funds")
    expect(declined?.rawCode).toBe("insufficient_funds")
    expect(declined?.rawMessage.length).toBeGreaterThan(0)
  })
)

it.effect.each([{ amount: 10_500n }, { amount: 500n }])("fails $amount with unavailable 503", ({ amount }) =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) => connector.authorize(authorizeRequest({ amount: ngn(amount) })))
    )
    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(503)
    }
  })
)

it.effect.each([{ amount: 10_408n }, { amount: 408n }])("times out on $amount", ({ amount }) =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) => connector.authorize(authorizeRequest({ amount: ngn(amount) })))
    )
    expect(error._tag).toBe("ConnectorTimeout")
  })
)

it.effect.each([{ amount: 2000n }, { amount: 1234n }, { amount: 0n }])("authorizes $amount", ({ amount }) =>
  Effect.gen(function*() {
    const result = yield* withConnector(config({}), (connector) =>
      connector.authorize(authorizeRequest({ amount: ngn(amount) }))
    )
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.amount.amount).toBe(amount)
      expect(result.reference).toBe(connectorReference(`sim_${paymentId}`))
    }
  })
)

const networkTokenUse = (tokenRef: string): NetworkTokenUse => ({
  tokenRef,
  networkToken: "4000000000000001",
  last4: "4242",
  expiry: { month: 12, year: 2030 },
  cryptogram: "cryptogram",
  eci: "05"
})

const approvingTokenRef = (): string => {
  for (let index = 0; index < 100; index += 1) {
    const tokenRef = `nt_${index}`
    if (outcomeOf(ngn(2n), card(plainToken), networkTokenUse(tokenRef))._tag === "success") {
      return tokenRef
    }
  }
  return "nt_none"
}

it.effect("approves a little more often with a network token, seeded", () =>
  Effect.gen(function*() {
    const declined = yield* Effect.flip(
      withConnector(config({}), (connector) =>
        connector.authorize(authorizeRequest({ amount: ngn(2n) }))
      )
    )
    expect(declined._tag).toBe("ConnectorDeclined")

    const approved = yield* withConnector(config({}), (connector) =>
      connector.authorize(
        authorizeRequest({
          amount: ngn(2n),
          networkToken: networkTokenUse(approvingTokenRef())
        })
      )
    )
    expect(approved._tag).toBe("authorized")
  })
)

it.effect("refuses a network token when the account does not accept one", () =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({ networkTokens: false }), (connector) =>
        connector.authorize(
          authorizeRequest({ amount: ngn(2000n), networkToken: networkTokenUse("nt_1") })
        )
      )
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
  })
)

it.effect("asks for the 3DS redirect, replays it for the same key, then completes on a new key", () =>
  Effect.gen(function*() {
    const request = authorizeRequest({ paymentMethod: card(threeDsToken), idempotencyKey: "3ds-1" })
    const results = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const first = yield* connector.authorize(request)
        const replay = yield* connector.authorize(request)
        const followUp = yield* connector.authorize({ ...request, idempotencyKey: "3ds-follow-up" })
        return { first, replay, followUp } as const
      })
    )
    expect(results.first._tag).toBe("requires_action")
    if (results.first._tag === "requires_action") {
      expect(results.first.nextAction._tag).toBe("redirect_to_url")
    }
    expect(results.replay._tag).toBe("requires_action")
    expect(results.followUp._tag).toBe("authorized")
  })
)

it.effect("treats a capture as the answer to an open challenge", () =>
  Effect.gen(function*() {
    const state = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const challenged = yield* connector.authorize(authorizeRequest({ paymentMethod: card(threeDsToken) }))
        const captured = yield* connector.capture({
          paymentId,
          reference: challenged.reference,
          amount: ngn(1000n),
          idempotencyKey: "capture-3ds"
        })
        const synced = yield* connector.sync({ reference: challenged.reference })
        return { challenged, captured, synced } as const
      })
    )
    expect(state.challenged._tag).toBe("requires_action")
    expect(state.captured._tag).toBe("captured")
    expect(state.synced.status._tag).toBe("captured")
  })
)

it.effect("reports an open challenge as authorized once the caller asks", () =>
  Effect.gen(function*() {
    const statuses = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const challenged = yield* connector.authorize(
          authorizeRequest({ paymentId: otherPaymentId, paymentMethod: card(threeDsToken) })
        )
        const first = yield* connector.sync({ reference: challenged.reference })
        const second = yield* connector.sync({ reference: challenged.reference })
        return [first.status._tag, second.status._tag] as const
      })
    )
    expect(statuses).toEqual(["authorized", "authorized"])
  })
)

it.effect("refuses an over-capture on a challenge payment and leaves the challenge open", () =>
  Effect.gen(function*() {
    const request = authorizeRequest({ paymentMethod: card(threeDsToken) })
    const state = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const challenged = yield* connector.authorize(request)
        const error = yield* Effect.flip(
          connector.capture({
            paymentId,
            reference: challenged.reference,
            amount: ngn(1001n),
            idempotencyKey: "capture-3ds-too-much"
          })
        )
        const replay = yield* connector.authorize(request)
        return { error, replay } as const
      })
    )
    expect(state.error._tag).toBe("ConnectorInvalidRequest")
    if (state.error._tag === "ConnectorInvalidRequest") {
      expect(state.error.field).toBe("amount")
    }
    expect(state.replay._tag).toBe("requires_action")
  })
)

it.effect("reports a sync status that follows captures and refunds", () =>
  Effect.gen(function*() {
    const state = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
        const before = yield* connector.sync({ reference: authorized.reference })
        yield* connector.capture({
          paymentId,
          reference: authorized.reference,
          amount: ngn(400n),
          idempotencyKey: "capture-1"
        })
        const partial = yield* connector.sync({ reference: authorized.reference })
        const capture = yield* connector.capture({
          paymentId,
          reference: authorized.reference,
          amount: ngn(600n),
          idempotencyKey: "capture-2"
        })
        const captured = yield* connector.sync({ reference: authorized.reference })
        const refund = yield* connector.refund({
          paymentId,
          refundId,
          reference: authorized.reference,
          amount: ngn(250n),
          idempotencyKey: "refund-1"
        })
        return { before, partial, captured, capture, refund } as const
      })
    )
    expect(state.before.status._tag).toBe("authorized")
    expect(state.partial.status._tag).toBe("partially_captured")
    expect(state.captured.status._tag).toBe("captured")
    expect(state.capture._tag).toBe("captured")
    expect(state.refund.refundReference).toBe(connectorReference(`sim_${refundId}`))
  })
)

/**
 * Reads the refund's verdict twice at one clock time, then an hour later, past
 * any settlement window.
 */
const refundVerdicts = (
  simulatorConfig: SimulatorConfig,
  nowMillis: number,
  seed: string
): Effect.Effect<Array<string>, ConnectorError> => {
  const stepping = steppingClock(nowMillis)
  return Effect.flatMap(Connector, (connector) =>
    Effect.gen(function*() {
      const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
      yield* connector.capture({
        paymentId,
        reference: authorized.reference,
        amount: ngn(1000n),
        idempotencyKey: "capture-1"
      })
      const refund = yield* connector.refund({
        paymentId,
        refundId,
        reference: authorized.reference,
        amount: ngn(250n),
        idempotencyKey: "refund-1"
      })
      const request = { refundId, reference: authorized.reference, refundReference: refund.refundReference }
      const first = yield* connector.syncRefund(request)
      const second = yield* connector.syncRefund(request)
      stepping.at(nowMillis + 60 * 60 * 1000)
      const settled = yield* connector.syncRefund(request)
      return [first._tag, second._tag, settled._tag]
    })
  ).pipe(
    Effect.provide(makeSimulatorLayer(simulatorConfig)),
    Effect.provide(offlineHttp),
    Effect.provideService(Clock.Clock, stepping.clock),
    Random.withSeed(seed)
  )
}

it.effect("reports a refund that was refunded as succeeded", () =>
  Effect.gen(function*() {
    const verdict = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
        yield* connector.capture({
          paymentId,
          reference: authorized.reference,
          amount: ngn(1000n),
          idempotencyKey: "capture-1"
        })
        const refund = yield* connector.refund({
          paymentId,
          refundId,
          reference: authorized.reference,
          amount: ngn(250n),
          idempotencyKey: "refund-1"
        })
        return yield* connector.syncRefund({
          refundId,
          reference: authorized.reference,
          refundReference: refund.refundReference
        })
      })
    )
    expect(verdict._tag).toBe("succeeded")
    if (verdict._tag === "succeeded") {
      expect(verdict.amount.amount).toBe(250n)
      expect(verdict.rawStatus).toBe("succeeded")
    }
  })
)

it.effect("keeps a refund recorded under a chaos failure rate pending until its window passes", () =>
  Effect.gen(function*() {
    const now = DateTime.toEpochMillis(timestamp("2026-11-28T12:00:00.000Z"))
    const chaos = config({ chaos: { failureRate: 0.01, outageWindows: [] } })
    const verdicts = yield* refundVerdicts(chaos, now, "verdict")
    expect(verdicts).toEqual(["pending", "pending", "succeeded"])
  })
)

it.effect("settles on the clock rather than on the call count", () =>
  Effect.gen(function*() {
    const now = DateTime.toEpochMillis(timestamp("2026-11-28T12:00:00.000Z"))
    const chaos = config({ chaos: { failureRate: 0.01, outageWindows: [] } })
    const first = yield* refundVerdicts(chaos, now, "verdict")
    const second = yield* refundVerdicts(chaos, now, "verdict")
    expect(second).toEqual(first)
  })
)

it.effect("refuses an unknown refund reference", () =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) =>
        connector.syncRefund({
          refundId,
          reference: connectorReference(`sim_${paymentId}`),
          refundReference: "sim_ref_missing"
        })
      )
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("refundReference")
    }
  })
)

it.effect("refuses to read a refund against another payment", () =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) =>
        Effect.gen(function*() {
          const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
          yield* connector.capture({
            paymentId,
            reference: authorized.reference,
            amount: ngn(1000n),
            idempotencyKey: "capture-1"
          })
          const refund = yield* connector.refund({
            paymentId,
            refundId,
            reference: authorized.reference,
            amount: ngn(250n),
            idempotencyKey: "refund-1"
          })
          const other = yield* connector.authorize(authorizeRequest({ paymentId: otherPaymentId }))
          return yield* connector.syncRefund({
            refundId,
            reference: other.reference,
            refundReference: refund.refundReference
          })
        })
      )
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("reference")
    }
  })
)

it.effect("rejects a capture above the authorized amount", () =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) =>
        Effect.gen(function*() {
          const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
          return yield* connector.capture({
            paymentId,
            reference: authorized.reference,
            amount: ngn(1001n),
            idempotencyKey: "capture-too-much"
          })
        })
      )
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("amount")
    }
  })
)

it.effect("voids an authorization and refuses later captures", () =>
  Effect.gen(function*() {
    const state = yield* withConnector(config({}), (connector) =>
      Effect.gen(function*() {
        const authorized = yield* connector.authorize(authorizeRequest({ amount: ngn(1000n) }))
        const voided = yield* connector.void({
          paymentId,
          reference: authorized.reference,
          idempotencyKey: "void-1"
        })
        const synced = yield* connector.sync({ reference: authorized.reference })
        const error = yield* Effect.flip(
          connector.capture({
            paymentId,
            reference: authorized.reference,
            amount: ngn(100n),
            idempotencyKey: "capture-after-void"
          })
        )
        return { voided, synced, error } as const
      })
    )
    expect(state.voided._tag).toBe("voided")
    expect(state.synced.status._tag).toBe("canceled")
    expect(state.error._tag).toBe("ConnectorInvalidRequest")
  })
)

it.effect("refuses an unknown reference", () =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(
      withConnector(config({}), (connector) => connector.sync({ reference: connectorReference("missing") }))
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("reference")
    }
  })
)

it.effect("draws the same latency sequence from the same seed", () =>
  Effect.gen(function*() {
    const latency = config({ latency: { minMs: 5, maxMs: 50 } })
    const first: Array<number> = []
    const second: Array<number> = []
    const run = (durations: Array<number>) =>
      withConnector(latency, (connector) =>
        Effect.gen(function*() {
          yield* connector.authorize(authorizeRequest({ idempotencyKey: "seed-1" }))
          return yield* connector.authorize(authorizeRequest({ idempotencyKey: "seed-2" }))
        })
      ).pipe(Effect.provideService(Clock.Clock, recordingClock(durations, 0)), Random.withSeed("zepay"))
    yield* run(first)
    yield* run(second)
    expect(first).toHaveLength(2)
    expect(second).toEqual(first)
    expect(first[0]).toBeGreaterThanOrEqual(5)
    expect(first[0]).toBeLessThanOrEqual(50)
  })
)

it.effect("fails with 503 inside an outage window", () =>
  Effect.gen(function*() {
    const window = { start: timestamp("2026-11-28T11:00:00.000Z"), end: timestamp("2026-11-28T13:00:00.000Z") }
    const outage = config({ chaos: { failureRate: 0, outageWindows: [window] } })
    const now = DateTime.toEpochMillis(timestamp("2026-11-28T12:00:00.000Z"))
    const error = yield* Effect.flip(
      withConnector(outage, (connector) => connector.authorize(authorizeRequest({}))).pipe(
        Effect.provideService(Clock.Clock, recordingClock([], now))
      )
    )
    expect(error._tag).toBe("ConnectorUnavailable")
  })
)

it.effect("lets an outage window expire", () =>
  Effect.gen(function*() {
    const window = { start: timestamp("2026-11-28T11:00:00.000Z"), end: timestamp("2026-11-28T13:00:00.000Z") }
    const outage = config({ chaos: { failureRate: 0, outageWindows: [window] } })
    const now = DateTime.toEpochMillis(timestamp("2026-11-28T14:00:00.000Z"))
    const result = yield* withConnector(outage, (connector) => connector.authorize(authorizeRequest({}))).pipe(
      Effect.provideService(Clock.Clock, recordingClock([], now))
    )
    expect(result._tag).toBe("authorized")
  })
)

it.effect("fails the share of calls set by failureRate", () =>
  Effect.gen(function*() {
    const chaos = config({ chaos: { failureRate: 1, outageWindows: [] } })
    const error = yield* Effect.flip(
      withConnector(chaos, (connector) => connector.authorize(authorizeRequest({}))).pipe(Random.withSeed("chaos"))
    )
    expect(error._tag).toBe("ConnectorUnavailable")
  })
)

const paymentEvent: WebhookEvent = {
  _tag: "payment",
  eventId: "evt_sim_1",
  occurredAt: timestamp("2026-11-28T12:00:00.000Z"),
  rawType: "payment.updated",
  reference: connectorReference(`sim_${paymentId}`),
  status: { _tag: "captured", amount: ngn(1000n), rawStatus: "captured" }
}

const verify = (request: WebhookRequest) =>
  withConnector(config({}), (connector) => connector.verifyWebhook(request))

const parse = (request: WebhookRequest) => withConnector(config({}), (connector) => connector.parseWebhook(request))

it.effect("accepts a signed webhook and parses it back", () =>
  Effect.gen(function*() {
    const signed = simulatorWebhookRequest(simulatorDefaults.webhookSecret, paymentEvent)
    const verified = yield* verify(signed)
    expect(verified).toBeUndefined()
    const parsed = yield* parse(signed)
    expect(Schema.encodeSync(WebhookEvent)(parsed)).toEqual(Schema.encodeSync(WebhookEvent)(paymentEvent))
  })
)

it.effect.each([
  {
    label: "a tampered body",
    request: () => {
      const signed = simulatorWebhookRequest(simulatorDefaults.webhookSecret, paymentEvent)
      return { ...signed, rawBody: `${signed.rawBody} ` }
    }
  },
  {
    label: "a missing signature",
    request: () => ({ ...simulatorWebhookRequest(simulatorDefaults.webhookSecret, paymentEvent), headers: {} })
  },
  {
    label: "a foreign secret",
    request: () => {
      const signed = simulatorWebhookRequest(simulatorDefaults.webhookSecret, paymentEvent)
      return {
        ...signed,
        headers: { "x-simulator-signature": signSimulatorWebhook("other-secret", signed.rawBody) }
      }
    }
  },
  {
    label: "a non-hex signature",
    request: () => ({
      ...simulatorWebhookRequest(simulatorDefaults.webhookSecret, paymentEvent),
      headers: { "x-simulator-signature": "zz" }
    })
  }
])("rejects $label", ({ request }) =>
  Effect.gen(function*() {
    const error = yield* Effect.flip(verify(request()))
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("parses a refund webhook", () =>
  Effect.gen(function*() {
    const event: WebhookEvent = {
      _tag: "refund",
      eventId: "evt_sim_2",
      occurredAt: timestamp("2026-11-28T12:00:00.000Z"),
      rawType: "refund.updated",
      reference: connectorReference("sim_ref_1"),
      paymentReference: connectorReference(`sim_${paymentId}`),
      status: "succeeded",
      amount: ngn(250n)
    }
    const parsed = yield* parse(simulatorWebhookRequest(simulatorDefaults.webhookSecret, event))
    expect(Schema.encodeSync(WebhookEvent)(parsed)).toEqual(Schema.encodeSync(WebhookEvent)(event))
  })
)

it.effect("rejects a signed body that is not a webhook event", () =>
  Effect.gen(function*() {
    const body = "{}"
    const request: WebhookRequest = {
      rawBody: body,
      headers: { "x-simulator-signature": signSimulatorWebhook(simulatorDefaults.webhookSecret, body) }
    }
    const error = yield* Effect.flip(parse(request))
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
  })
)

it.effect("declares the capabilities routing reads", () =>
  Effect.gen(function*() {
    const capabilities = yield* withConnector(config({}), (connector) => Effect.succeed(connector.capabilities))
    expect(capabilities.connector).toBe("simulator")
    expect(capabilities.methods).toContain("card")
    expect(capabilities.currencies).toContain("NGN")
    expect(capabilities.countries).toContain("NG")
    expect(capabilities.webhook).toBe("hmac_sha256")
    expect(capabilities.partialCapture).toBe(true)
  })
)

it.effect("builds a Connector service from config", () =>
  Effect.gen(function*() {
    const connector = yield* Connector
    expect(connector.capabilities.partialCapture).toBe(true)
    expect(connectorAccountId).toBeDefined()
    expect(connector.capabilities.connector).toBe("simulator")
  }).pipe(Effect.provide(makeSimulatorLayer(config({}))))
)

it.effect("keeps a card without 3ds on the success path", () =>
  Effect.gen(function*() {
    const result = yield* withConnector(config({}), (connector) =>
      connector.authorize(authorizeRequest({ paymentMethod: card(plainToken) }))
    )
    expect(result._tag).toBe("authorized")
  })
)

it.effect("publishes its payments and refunds as provider history", () =>
  withConnector(config({}), (connector) =>
    Effect.gen(function*() {
      const reference = connectorReference(`sim_${paymentId}`)
      yield* connector.authorize(authorizeRequest({ amount: ngn(2000n) }))
      yield* connector.capture({
        paymentId,
        reference,
        amount: ngn(2000n),
        idempotencyKey: "capture-1"
      })
      yield* connector.refund({
        paymentId,
        refundId,
        reference,
        amount: ngn(500n),
        idempotencyKey: "refund-1"
      })
      expect(connector.listTransactions).toBeDefined()
      if (connector.listTransactions === undefined) {
        return
      }
      const rows = yield* connector.listTransactions({ from: "1970-01-01", to: "2100-01-01" })
      expect(rows.map((row) => [row.kind, row.status, row.amountMinor, row.reference])).toEqual([
        ["payin", "succeeded", 2000n, `sim_${paymentId}`],
        ["refund", "succeeded", 500n, `sim_${refundId}`]
      ])
    })
  )
)
