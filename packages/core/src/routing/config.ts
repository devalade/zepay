import { ValidationFailed } from "@zepay/domain"
import type { ValidationIssue } from "@zepay/domain"
import { Effect, Schema, SchemaIssue } from "effect"
import { BreakerSettings } from "./breaker.ts"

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

// Learning is not a merchant setting: every merchant gets the same exploration
// floor and memory, so the attempt data alone decides the ranking.
export const banditSettings: BanditSettings = Schema.decodeUnknownSync(BanditSettings)({})

export const RoutingOptimization = Schema.Literals(["approval", "balanced"])

export type RoutingOptimization = typeof RoutingOptimization.Type

export const RoutingConfig = Schema.Struct({
  optimize: RoutingOptimization.pipe(Schema.withDecodingDefaultKey(Effect.succeed("approval"))),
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
