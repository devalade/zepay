import {
  CaptureMode as CaptureModeSchema,
  ConnectorAccountId as ConnectorAccountIdSchema,
  CurrencyCode as CurrencyCodeSchema,
  ValidationFailed
} from "@zepay/domain"
import type { ValidationIssue } from "@zepay/domain"
import { Effect, Schema, SchemaIssue } from "effect"
import { BreakerSettings } from "./breaker.ts"
import { CountryCode, RoutingMethod } from "./model.ts"

export const AmountClause = Schema.Struct({
  minMinor: Schema.optionalKey(Schema.BigIntFromString),
  maxMinor: Schema.optionalKey(Schema.BigIntFromString)
})

export type AmountClause = typeof AmountClause.Type

export const RuleClause = Schema.Struct({
  currency: Schema.optionalKey(CurrencyCodeSchema),
  method: Schema.optionalKey(RoutingMethod),
  country: Schema.optionalKey(CountryCode),
  captureMode: Schema.optionalKey(CaptureModeSchema),
  amount: Schema.optionalKey(AmountClause)
})

export type RuleClause = typeof RuleClause.Type

export const RoutingRule = Schema.Struct({
  id: Schema.NonEmptyString,
  when: RuleClause,
  accounts: Schema.NonEmptyArray(ConnectorAccountIdSchema)
})

export type RoutingRule = typeof RoutingRule.Type

export const SplitWeight = Schema.Struct({
  connectorAccountId: ConnectorAccountIdSchema,
  weight: Schema.Int.check(Schema.isGreaterThan(0))
})

export type SplitWeight = typeof SplitWeight.Type

export const WeightedSplit = Schema.Struct({
  weights: Schema.NonEmptyArray(SplitWeight)
})

export type WeightedSplit = typeof WeightedSplit.Type

export const BetaPrior = Schema.Struct({
  alpha: Schema.Finite.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(1))
  ),
  beta: Schema.Finite.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(1))
  )
})

export type BetaPrior = typeof BetaPrior.Type

export const BanditSettings = Schema.Struct({
  prior: BetaPrior.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  explorationFloor: Schema.Finite.check(
    Schema.isBetween({ minimum: 0, maximum: 1 })
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(0.05))),
  decay: Schema.Finite.check(
    Schema.isGreaterThan(0),
    Schema.isLessThanOrEqualTo(1)
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(0.999)))
})

export type BanditSettings = typeof BanditSettings.Type

export const RoutingOptimization = Schema.Literals(["approval", "balanced"])

export type RoutingOptimization = typeof RoutingOptimization.Type

export const RoutingConfig = Schema.Struct({
  rules: Schema.Array(RoutingRule).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  optimize: RoutingOptimization.pipe(Schema.withDecodingDefaultKey(Effect.succeed("approval"))),
  split: Schema.optionalKey(WeightedSplit),
  bandit: BanditSettings.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  breaker: BreakerSettings.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  maxAttempts: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(3))
  ),
  timeBudgetMs: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(120_000))
  )
})

export type RoutingConfig = typeof RoutingConfig.Type

const standardIssues = SchemaIssue.makeFormatterStandardSchemaV1()

type IssuePathSegment = PropertyKey | { readonly key: PropertyKey }

const segmentName = (segment: IssuePathSegment): string =>
  typeof segment === "object" ? String(segment.key) : String(segment)

const toValidationIssue = (
  path: ReadonlyArray<IssuePathSegment> | undefined,
  message: string
): ValidationIssue => ({
  path: (path ?? []).map(segmentName),
  message
})

const toValidationFailed = (error: Schema.SchemaError): ValidationFailed => {
  const [first, ...rest] = standardIssues(error.issue).issues
  if (first === undefined) {
    return new ValidationFailed({ issues: [{ path: [], message: "Routing config failed to decode" }] })
  }
  return new ValidationFailed({
    issues: [
      toValidationIssue(first.path, first.message),
      ...rest.map((entry) => toValidationIssue(entry.path, entry.message))
    ]
  })
}

export const decodeRoutingConfig = Effect.fn("decodeRoutingConfig")(function* (
  input: unknown
): Effect.fn.Return<RoutingConfig, ValidationFailed> {
  return yield* Schema.decodeUnknownEffect(RoutingConfig, { onExcessProperty: "error" })(input).pipe(
    Effect.mapError(toValidationFailed)
  )
})

export const defaultRoutingConfig: RoutingConfig = Schema.decodeUnknownSync(RoutingConfig, {
  onExcessProperty: "error"
})({})
