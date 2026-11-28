import { it } from "@effect/vitest"
import { Clock, Effect, Option, Random, Schema } from "effect"
import { expect } from "vitest"
import { AttemptId, IdGenerator, PaymentId } from "../src/ids.ts"

const clockAt = (millis: number): Clock.Clock => ({
  currentTimeMillisUnsafe: () => millis,
  currentTimeMillis: Effect.succeed(millis),
  currentTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
  currentTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
  monotonicTimeNanosUnsafe: () => 0n,
  monotonicTimeNanos: Effect.succeed(0n),
  sleep: () => Effect.void
})

const sequenceRandom = (start: number): Random.Random => {
  let next = start
  return {
    nextIntUnsafe: () => {
      next += 1
      return next
    },
    nextDoubleUnsafe: () => 0.5
  }
}

const runIds = <A>(millis: number, start: number, program: Effect.Effect<A, never, IdGenerator>): A =>
  Effect.runSync(
    program.pipe(
      Effect.provide(IdGenerator.layer),
      Effect.provideService(Clock.Clock, clockAt(millis)),
      Effect.provideService(Random.Random, sequenceRandom(start))
    )
  )

const nextPaymentId = Effect.gen(function*() {
  const ids = yield* IdGenerator
  return yield* ids.paymentId()
})

const ULID_BODY = /^[0-9A-HJKMNPQRSTVWXYZ]{26}$/

it.effect("generates one branded ULID per prefix", () =>
  Effect.gen(function*() {
    const ids = yield* IdGenerator
    const generated = [
      ["pay_", yield* ids.paymentId()],
      ["att_", yield* ids.attemptId()],
      ["ref_", yield* ids.refundId()],
      ["mer_", yield* ids.merchantId()],
      ["ca_", yield* ids.connectorAccountId()],
      ["tok_", yield* ids.tokenId()],
      ["evt_", yield* ids.eventId()],
      ["whk_", yield* ids.webhookId()],
      ["key_", yield* ids.apiKeyId()]
    ] as const
    for (const [prefix, id] of generated) {
      expect(id.startsWith(prefix)).toBe(true)
      expect(ULID_BODY.test(id.slice(prefix.length))).toBe(true)
    }
    expect(new Set(generated.map(([, id]) => id)).size).toBe(generated.length)
  }).pipe(
    Effect.provide(IdGenerator.layer),
    Effect.provideService(Clock.Clock, clockAt(1_700_000_000_000)),
    Effect.provideService(Random.Random, sequenceRandom(1))
  )
)

it("orders ids by creation time", () => {
  const earlier = runIds(1_700_000_000_000, 1, nextPaymentId)
  const later = runIds(1_700_000_000_001, 1, nextPaymentId)
  expect(earlier < later).toBe(true)
})

it("repeats the same id for the same clock and randomness", () => {
  expect(runIds(1_700_000_000_000, 7, nextPaymentId)).toBe(
    runIds(1_700_000_000_000, 7, nextPaymentId)
  )
})

it("mints distinct ids in the same millisecond", () => {
  expect(runIds(1_700_000_000_000, 1, nextPaymentId)).not.toBe(
    runIds(1_700_000_000_000, 100_000, nextPaymentId)
  )
})

it("parse and brand only ids that carry their own prefix", () => {
  const payment = runIds(1_700_000_000_000, 1, nextPaymentId)
  expect(Option.isSome(Schema.decodeUnknownOption(PaymentId)(payment))).toBe(true)
  expect(Option.isSome(Schema.decodeUnknownOption(AttemptId)(payment))).toBe(false)
  expect(
    Option.isSome(Schema.decodeUnknownOption(PaymentId)(payment.replace("pay_", "att_")))
  ).toBe(false)
})

it("rejects bodies that are not canonical ULIDs", () => {
  const valid = "pay_01HF7YAT00000G000008000003"
  expect(Option.isSome(Schema.decodeUnknownOption(PaymentId)(valid))).toBe(true)
  expect(Option.isSome(Schema.decodeUnknownOption(PaymentId)("pay_01HF7YAT"))).toBe(false)
  expect(
    Option.isSome(Schema.decodeUnknownOption(PaymentId)("pay_01hf7yat00000g000008000003"))
  ).toBe(false)
  expect(
    Option.isSome(Schema.decodeUnknownOption(PaymentId)("pay_01HF7YAT00000G00000800000I"))
  ).toBe(false)
  expect(
    Option.isSome(Schema.decodeUnknownOption(PaymentId)("pay_81HF7YAT00000G000008000003"))
  ).toBe(false)
  expect(
    Option.isSome(Schema.decodeUnknownOption(PaymentId)("pay_01HF7YAT00000G00000800000-"))
  ).toBe(false)
})
