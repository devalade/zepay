import { Schema } from "effect"
import { MerchantId, Money, NetworkToken, NetworkTokenStatus, TokenId } from "@zepay/domain"
import { Card } from "./card.ts"

export const TokenizeCommand = Schema.Struct({
  token: TokenId,
  merchantId: MerchantId,
  card: Card,
  createdAt: Schema.String,
  /**
   * True when the card is being saved for a renewal or an off-session payment.
   * The vault provisions a network token in the background for that card.
   */
  saveForOffSession: Schema.optionalKey(Schema.Boolean)
})

export type TokenizeCommand = typeof TokenizeCommand.Type

export const DetokenizeCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId
})

export type DetokenizeCommand = typeof DetokenizeCommand.Type

export const NetworkTokenCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId
})

export type NetworkTokenCommand = typeof NetworkTokenCommand.Type

export const NetworkTokenCryptogramCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId,
  amount: Money
})

export type NetworkTokenCryptogramCommand = typeof NetworkTokenCryptogramCommand.Type

export const NetworkTokenRefreshCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId,
  card: Card
})

export type NetworkTokenRefreshCommand = typeof NetworkTokenRefreshCommand.Type

export const NetworkTokenStatusCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId,
  status: NetworkTokenStatus
})

export type NetworkTokenStatusCommand = typeof NetworkTokenStatusCommand.Type

const refused = {
  ok: Schema.Literal(false),
  error: Schema.Literal("VaultTokenInvalid"),
  token: Schema.String
}

const networkRefused = {
  ok: Schema.Literal(false),
  error: Schema.Literals([
    "VaultTokenInvalid",
    "NetworkTokenMissing",
    "NetworkTokenInactive",
    "TokenizationFailed"
  ]),
  token: Schema.String
}

export const TokenizeResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct(refused)
])

export type TokenizeResult = typeof TokenizeResult.Type

export const DetokenizeResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), card: Card }),
  Schema.Struct(refused)
])

export type DetokenizeResult = typeof DetokenizeResult.Type

export const CardFingerprintResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), fingerprint: Schema.String }),
  Schema.Struct(refused)
])

export type CardFingerprintResult = typeof CardFingerprintResult.Type

export const ProvisionResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct(refused)
])

export type ProvisionResult = typeof ProvisionResult.Type

export const NetworkTokenResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), networkToken: NetworkToken }),
  Schema.Struct(networkRefused)
])

export type NetworkTokenResult = typeof NetworkTokenResult.Type

export const NetworkTokenCryptogramResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), cryptogram: Schema.String, eci: Schema.String }),
  Schema.Struct(networkRefused)
])

export type NetworkTokenCryptogramResult = typeof NetworkTokenCryptogramResult.Type

export const NetworkTokenRefreshResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct(networkRefused)
])

export type NetworkTokenRefreshResult = typeof NetworkTokenRefreshResult.Type

export interface VaultStub {
  tokenize(requestJson: string): Promise<string>
  detokenize(requestJson: string): Promise<string>
  cardFingerprint(requestJson: string): Promise<string>
  provisionNetworkToken(requestJson: string): Promise<string>
  networkToken(requestJson: string): Promise<string>
  networkTokenCryptogram(requestJson: string): Promise<string>
  refreshNetworkToken(requestJson: string): Promise<string>
  setNetworkTokenStatus(requestJson: string): Promise<string>
}
