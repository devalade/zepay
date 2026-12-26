import { Effect, Schema, SchemaIssue } from "effect"
import { ValidationFailed } from "@zepay/domain"
import type { MobileMoneyProvider, ValidationIssue } from "@zepay/domain"
import type { ConnectorShape } from "./Connector.ts"
import type { ConnectorCapabilities } from "./definitions.ts"

/** One credential the merchant types into the console, in the order it is shown. */
export interface ConnectorCredentialField {
  /** The credential key the adapter reads, and a key of the definition's schema. */
  readonly name: string
  readonly label: string
  readonly placeholder: string
  /** A password field: the console never renders the value back. */
  readonly secret: boolean
  readonly optional: boolean
  /** Stable DOM id for the console field. Defaults to `name`. */
  readonly key?: string
}

/** A mobile money network in one country: what a payout can be sent to. */
export interface Wallet {
  readonly network: MobileMoneyProvider
  readonly country: string
}

type CredentialFieldSchema = Schema.String | Schema.optionalKey<Schema.String>

export type CredentialSchema = Schema.Struct<{ readonly [key: string]: CredentialFieldSchema }>

/**
 * One provider, declared in its own folder. Everything else in the product is
 * derived from the definitions list, so adding a provider is a folder and one
 * line there.
 */
export interface ConnectorDefinition {
  readonly kind: string
  readonly label: string
  /** Brand id the console resolves to a mark. */
  readonly logo: string
  readonly credentials: CredentialSchema
  readonly credentialFields: ReadonlyArray<ConnectorCredentialField>
  /** Present only when the provider has a host the console may switch to. */
  readonly sandboxBaseUrl?: string
  readonly capabilities: ConnectorCapabilities
  /** Every wallet this provider can send money to. Present only when it can pay out. */
  readonly payoutWallets?: ReadonlyArray<Wallet>
  readonly make: (
    credentials: Readonly<Record<string, string>>
  ) => Effect.Effect<ConnectorShape, ValidationFailed>
  /**
   * Splits a batch callback into the single-item payloads the adapter parses.
   * Only providers that batch need it; everything else is already one payload.
   */
  readonly webhookPayloads?: (rawBody: string) => ReadonlyArray<string>
}

/** The form schema of a definition: required fields reject an empty value. */
export const credentialSchemaOf = (
  fields: ReadonlyArray<ConnectorCredentialField>
): CredentialSchema =>
  Schema.Struct(
    Object.fromEntries(
      fields.map(
        (field): [string, CredentialFieldSchema] => [
          field.name,
          field.optional ? Schema.optionalKey(Schema.String) : Schema.NonEmptyString
        ]
      )
    )
  )

export const credentialFieldsOf = (
  definition: ConnectorDefinition
): ReadonlyArray<ConnectorCredentialField> => definition.credentialFields

export const hasSandboxSwitch = (definition: ConnectorDefinition): boolean =>
  definition.sandboxBaseUrl !== undefined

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
  const [firstIssue, ...rest] = standardIssues(error.issue).issues
  if (firstIssue === undefined) {
    return new ValidationFailed({ issues: [{ path: ["credentials"], message: "credentials failed to decode" }] })
  }
  return new ValidationFailed({
    issues: [
      toValidationIssue(firstIssue.path, firstIssue.message),
      ...rest.map((issue) => toValidationIssue(issue.path, issue.message))
    ]
  })
}

export const decodeConfig = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  input: unknown
): Effect.Effect<S["Type"], ValidationFailed> =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(toValidationFailed))
