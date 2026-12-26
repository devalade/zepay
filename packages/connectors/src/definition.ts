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
  /** Asked for live keys only: the provider's sandbox has no use for it. */
  readonly liveOnly?: boolean
  /** Every new account needs it, and accounts saved before it was asked for work without it. */
  readonly newAccounts?: boolean
  /** Where the merchant finds it. */
  readonly hint?: string
  /** Says what is wrong with a value that cannot be right, before anything is sent. */
  readonly problemOf?: (value: string) => string | undefined
  /** Stable DOM id for the console field. Defaults to `name`. */
  readonly key?: string
}

/** A mobile money network in one country: what a payout can be sent to. */
export interface Wallet {
  readonly network: MobileMoneyProvider
  readonly country: string
}

type CredentialFieldSchema = Schema.String | Schema.optionalKey<Schema.String>

type Credentials = Readonly<Record<string, string>>

export type Mode = "test" | "live"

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
  /** Which of the provider's two worlds these keys are from, for a provider whose keys say so. */
  readonly keysMode?: (credentials: Credentials) => Mode | undefined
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

/** The schema of stored credentials: fields every account must have reject an empty value. */
export const credentialSchemaOf = (
  fields: ReadonlyArray<ConnectorCredentialField>
): CredentialSchema =>
  Schema.Struct(
    Object.fromEntries(
      fields.map(
        (field): [string, CredentialFieldSchema] => [
          field.name,
          field.optional || field.liveOnly === true || field.newAccounts === true ? Schema.optionalKey(Schema.String) : Schema.NonEmptyString
        ]
      )
    )
  )

export const credentialFieldsOf = (
  definition: ConnectorDefinition
): ReadonlyArray<ConnectorCredentialField> => definition.credentialFields

/** Reads the mode off a key's own start, as in `sk_test_` and `sk_live_`. */
export const modeByStart =
  (test: RegExp, live: RegExp) =>
  ({ secretKey = "" }: Credentials): Mode | undefined => {
    if (test.test(secretKey)) {
      return "test"
    }
    return live.test(secretKey) ? "live" : undefined
  }

/** False for a provider with no sandbox: its keys always move real money, so it has no place in test. */
export const hasSandbox = (definition: ConnectorDefinition): boolean =>
  definition.sandboxBaseUrl !== undefined || definition.keysMode !== undefined

/** What the merchant is asked to paste. */
export const askedFieldsOf = (definition: ConnectorDefinition, mode: Mode): ReadonlyArray<ConnectorCredentialField> =>
  definition.credentialFields.filter((field) => !(mode === "test" && field.liveOnly === true))

/** What a new account still needs. */
export const missingFieldsOf = (
  definition: ConnectorDefinition,
  credentials: Credentials,
  mode: Mode
): ReadonlyArray<ConnectorCredentialField> =>
  askedFieldsOf(definition, mode).filter((field) => !field.optional && (credentials[field.name] ?? "").trim() === "")

/** The credentials with the host of their mode, never one the caller chose. */
export const placedIn = (definition: ConnectorDefinition, credentials: Credentials, mode: Mode): Credentials => {
  const { baseUrl: _chosen, ...own } = credentials
  return mode === "test" && definition.sandboxBaseUrl !== undefined
    ? { ...own, baseUrl: definition.sandboxBaseUrl }
    : own
}

/** Why these keys cannot be used in this mode, if they cannot. */
export const modeProblemOf = (definition: ConnectorDefinition, credentials: Credentials, mode: Mode): string | undefined => {
  if (definition.kind === "simulator") {
    return mode === "live" ? "The simulator moves no money, so it works in test only." : undefined
  }
  if (mode === "test" && !hasSandbox(definition)) {
    return `${definition.label} has no sandbox, so a test would move real money. Connect it in live.`
  }
  const from = definition.keysMode?.(placedIn(definition, credentials, mode))
  if (from === undefined || from === mode) {
    return undefined
  }
  return from === "live"
    ? `These are live ${definition.label} keys, and you are in test. Use their sandbox keys, or switch to live.`
    : `These are ${definition.label} sandbox keys, and you are in live. Use their live keys, or switch to test.`
}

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
