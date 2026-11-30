import { Effect, Schema } from "effect"
import { CurrencyCode } from "./money.ts"
import { Timestamp } from "./time.ts"

export const fraudDecisions = ["allow", "review", "block"] as const

export const FraudDecision = Schema.Literals(fraudDecisions)

export type FraudDecision = typeof FraudDecision.Type

export const fraudSources = ["builtin", "provider", "provider_failed"] as const

export const FraudSource = Schema.Literals(fraudSources)

export type FraudSource = typeof FraudSource.Type

export const fraudDimensions = ["card_token", "phone", "email", "ip"] as const

export const FraudDimension = Schema.Literals(fraudDimensions)

export type FraudDimension = typeof FraudDimension.Type

const Score = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

export const FraudCheck = Schema.Struct({
  score: Score,
  decision: FraudDecision,
  reasons: Schema.Array(Schema.String),
  source: FraudSource,
  checkedAt: Timestamp
})

export type FraudCheck = typeof FraudCheck.Type

export const FraudAmountThreshold = Schema.Struct({
  currency: CurrencyCode,
  amount: Schema.BigIntFromString
})

export type FraudAmountThreshold = typeof FraudAmountThreshold.Type

export const FraudAmountRule = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  thresholds: Schema.Array(FraudAmountThreshold).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([]))
  )
})

export type FraudAmountRule = typeof FraudAmountRule.Type

export const FraudVelocityRule = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  hourlyLimit: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(5))
  ),
  dailyLimit: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(20))
  )
})

export type FraudVelocityRule = typeof FraudVelocityRule.Type

export const FraudCountryRule = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true)))
})

export type FraudCountryRule = typeof FraudCountryRule.Type

export const FraudBlocklist = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  cardTokens: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  phones: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  emails: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  ips: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  countries: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
})

export type FraudBlocklist = typeof FraudBlocklist.Type

export const FraudRules = Schema.Struct({
  reviewAt: Score.pipe(Schema.withDecodingDefaultKey(Effect.succeed(60))),
  blockAt: Score.pipe(Schema.withDecodingDefaultKey(Effect.succeed(85))),
  amount: FraudAmountRule.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  velocity: FraudVelocityRule.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  country: FraudCountryRule.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  blocklist: FraudBlocklist.pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))
})

export type FraudRules = typeof FraudRules.Type

export const defaultFraudRules: FraudRules = Schema.decodeUnknownSync(FraudRules)({})

/**
 * What the built-in rules look at. A field the payment does not carry simply
 * cannot trigger its rule; the check never guesses a missing value.
 */
export const FraudCheckInput = Schema.Struct({
  amount: Schema.Struct({
    currency: CurrencyCode,
    amount: Schema.BigIntFromString
  }),
  cardToken: Schema.optionalKey(Schema.String),
  phoneNumber: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  ip: Schema.optionalKey(Schema.String),
  shopperCountry: Schema.optionalKey(Schema.String),
  cardCountry: Schema.optionalKey(Schema.String),
  phoneCountry: Schema.optionalKey(Schema.String)
})

export type FraudCheckInput = typeof FraudCheckInput.Type

export const FraudVelocityCount = Schema.Struct({
  dimension: FraudDimension,
  value: Schema.String,
  hour: Schema.Int,
  day: Schema.Int
})

export type FraudVelocityCount = typeof FraudVelocityCount.Type

export type FraudHistory = ReadonlyArray<FraudVelocityCount>

export interface FraudAssessment {
  readonly score: number
  readonly decision: FraudDecision
  readonly reasons: ReadonlyArray<string>
}
