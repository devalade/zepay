import { FraudRules, ValidationFailed } from "@zepay/domain"
import type { ValidationIssue } from "@zepay/domain"
import { Effect, Schema, SchemaIssue } from "effect"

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
    return new ValidationFailed({ issues: [{ path: [], message: "Fraud rules failed to decode" }] })
  }
  return new ValidationFailed({
    issues: [
      toValidationIssue(first.path, first.message),
      ...rest.map((entry) => toValidationIssue(entry.path, entry.message))
    ]
  })
}

export const decodeFraudRules = Effect.fn("decodeFraudRules")(function* (
  input: unknown
): Effect.fn.Return<FraudRules, ValidationFailed> {
  const rules = yield* Schema.decodeUnknownEffect(FraudRules, { onExcessProperty: "error" })(input).pipe(
    Effect.mapError(toValidationFailed)
  )
  if (rules.blockAt < rules.reviewAt) {
    return yield* new ValidationFailed({
      issues: [
        {
          path: ["blockAt"],
          message: "the block threshold must be at least the review threshold"
        }
      ]
    })
  }
  return rules
})
