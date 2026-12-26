export interface CheckoutConfig {
  readonly secretKey: string
  readonly webhookSecret: string
  readonly baseUrl: string
  readonly timeoutMs: number
}

export interface CheckoutConfigInput {
  readonly secretKey: string
  readonly webhookSecret: string
  /** The client ID, its first eight characters, or the whole base URL: whichever the merchant copied. */
  readonly clientId?: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

export const checkoutSandboxBaseUrl = "https://api.sandbox.checkout.com"

const pastedClientId = /^\s*(?:https:\/\/|cli_)?([a-z0-9]{8})(?:[a-z0-9]*|\.api\.(?:sandbox\.)?checkout\.com\/?)\s*$/u

/** The part of the host that belongs to one merchant. */
export const merchantPrefixOf = (clientId: string): string | undefined => pastedClientId.exec(clientId)?.[1]

const sandboxKey = /^sk_(?:sbox|test)_/u

/**
 * Checkout.com gives each merchant its own host. An account saved before the
 * client ID was asked for keeps the shared sandbox host.
 */
const hostOf = ({ clientId, secretKey }: CheckoutConfigInput): string => {
  const prefix = clientId === undefined ? undefined : merchantPrefixOf(clientId)
  if (prefix === undefined) {
    return checkoutSandboxBaseUrl
  }
  return `https://${prefix}.api.${sandboxKey.test(secretKey) ? "sandbox." : ""}checkout.com`
}

export const isCheckoutSandbox = (input: CheckoutConfigInput): boolean =>
  (input.baseUrl ?? hostOf(input)).includes(".sandbox.")

export const checkoutConfig = (input: CheckoutConfigInput): CheckoutConfig => ({
  secretKey: input.secretKey,
  webhookSecret: input.webhookSecret,
  baseUrl: (input.baseUrl ?? hostOf(input)).replace(/\/+$/, ""),
  timeoutMs: input.timeoutMs ?? 30_000
})
