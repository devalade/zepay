import { Schema } from "effect"
import { MerchantId, TokenId } from "@zepay/domain"
import { Card } from "./card.ts"

export const TokenizeCommand = Schema.Struct({
  token: TokenId,
  merchantId: MerchantId,
  card: Card,
  createdAt: Schema.String
})

export type TokenizeCommand = typeof TokenizeCommand.Type

export const DetokenizeCommand = Schema.Struct({
  merchantId: MerchantId,
  token: TokenId
})

export type DetokenizeCommand = typeof DetokenizeCommand.Type

const refused = {
  ok: Schema.Literal(false),
  error: Schema.Literal("VaultTokenInvalid"),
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

export interface VaultStub {
  tokenize(requestJson: string): Promise<string>
  detokenize(requestJson: string): Promise<string>
}
