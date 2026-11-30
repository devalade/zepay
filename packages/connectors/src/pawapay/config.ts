import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One pawaPay integration. `baseUrl` is the live host by default; a test
 * account points it at the sandbox host. There is no default token, so a
 * connector without credentials fails at construction, not at the first charge.
 */
export const PawapayConfig = Schema.Struct({
  apiToken: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type PawapayConfig = typeof PawapayConfig.Type

export const pawapayLiveBaseUrl = "https://api.pawapay.io"

export const pawapaySandboxBaseUrl = "https://api.sandbox.pawapay.io"

export const pawapayDefaults = { timeoutMs: 30_000 }
