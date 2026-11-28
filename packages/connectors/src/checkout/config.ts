export interface CheckoutConfig {
  readonly secretKey: string
  readonly webhookSecret: string
  readonly baseUrl: string
  readonly timeoutMs: number
}

export interface CheckoutConfigInput {
  readonly secretKey: string
  readonly webhookSecret: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

export const checkoutSandboxBaseUrl = "https://api.sandbox.checkout.com"

export const checkoutConfig = (input: CheckoutConfigInput): CheckoutConfig => ({
  secretKey: input.secretKey,
  webhookSecret: input.webhookSecret,
  baseUrl: (input.baseUrl ?? checkoutSandboxBaseUrl).replace(/\/+$/, ""),
  timeoutMs: input.timeoutMs ?? 30_000
})
