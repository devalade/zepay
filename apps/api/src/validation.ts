import type { Schema} from "effect";
import { SchemaIssue } from "effect"
import { ValidationFailed } from "@zepay/domain"
import type { ValidationIssue } from "@zepay/domain"

const standardIssues = SchemaIssue.makeFormatterStandardSchemaV1()

type IssuePathSegment = PropertyKey | { readonly key: PropertyKey }

const segmentName = (segment: IssuePathSegment): string =>
  typeof segment === "object" ? String(segment.key) : String(segment)

const toIssue = (path: ReadonlyArray<IssuePathSegment> | undefined, message: string): ValidationIssue => ({
  path: (path ?? []).map(segmentName),
  message
})

export const toValidationFailed = (error: Schema.SchemaError): ValidationFailed => {
  const [first, ...rest] = standardIssues(error.issue).issues
  if (first === undefined) {
    return new ValidationFailed({ issues: [{ path: [], message: "request failed to decode" }] })
  }
  return new ValidationFailed({
    issues: [toIssue(first.path, first.message), ...rest.map((entry) => toIssue(entry.path, entry.message))]
  })
}
