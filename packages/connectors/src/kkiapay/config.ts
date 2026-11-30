import { Schema } from "effect"

const nonEmpty = Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty value"))
const positive = Schema.makeFilter((value: number) => (value > 0 ? undefined : "expected a positive integer"))

/**
 * One KkiaPay integration. `baseUrl` is the live host by default; a test
 * account points it at the sandbox host. KkiaPay names three keys: the public
 * key starts a debit, the private and secret keys read and revert a
 * transaction, and the dashboard hash secret signs the callback.
 */
export const KkiapayConfig = Schema.Struct({
  publicKey: Schema.String.pipe(Schema.check(nonEmpty)),
  privateKey: Schema.String.pipe(Schema.check(nonEmpty)),
  secretKey: Schema.String.pipe(Schema.check(nonEmpty)),
  webhookSecret: Schema.String.pipe(Schema.check(nonEmpty)),
  baseUrl: Schema.optional(Schema.String.pipe(Schema.check(nonEmpty))),
  timeoutMs: Schema.optional(Schema.Int.pipe(Schema.check(positive)))
})

export type KkiapayConfig = typeof KkiapayConfig.Type

export const kkiapayLiveBaseUrl = "https://api.kkiapay.me"

export const kkiapaySandboxBaseUrl = "https://api-sandbox.kkiapay.me"

/** Where KkiaPay posts a payment callback: Zepay's inbound webhook for one account. */
export const kkiapayCallbackBaseUrl = "https://zepay.zecreator.com"

export const kkiapayCallbackUrlOf = (connectorAccountId: string): string =>
  `${kkiapayCallbackBaseUrl}/webhooks/kkiapay/${connectorAccountId}`

export const kkiapayDefaults = { timeoutMs: 30_000 }
