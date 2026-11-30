import { Schema } from "effect"

export { CountryCode, countryCode } from "./primitives.ts"

export const paymentMethodKinds = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const PaymentMethodKind = Schema.Literals(paymentMethodKinds)

export type PaymentMethodKind = typeof PaymentMethodKind.Type

export const webhookStyles = [
  "hmac_sha256",
  "hmac_sha512",
  "asymmetric_signature",
  "basic_auth",
  "shared_secret",
  "none"
] as const

export const WebhookStyle = Schema.Literals(webhookStyles)

export type WebhookStyle = typeof WebhookStyle.Type
