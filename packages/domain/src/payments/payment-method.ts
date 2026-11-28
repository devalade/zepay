import { Schema } from "effect"
import { TokenId } from "../ids.ts"

export const mobileMoneyProviders = ["mtn", "orange", "mpesa"] as const

export const MobileMoneyProvider = Schema.Literals(mobileMoneyProviders)

export type MobileMoneyProvider = typeof MobileMoneyProvider.Type

export const CardPaymentMethod = Schema.TaggedStruct("card", {
  token: TokenId
})

export type CardPaymentMethod = typeof CardPaymentMethod.Type

export const MobileMoneyPaymentMethod = Schema.TaggedStruct("mobile_money", {
  provider: MobileMoneyProvider,
  phoneNumber: Schema.String
})

export type MobileMoneyPaymentMethod = typeof MobileMoneyPaymentMethod.Type

export const BankTransferPaymentMethod = Schema.TaggedStruct("bank_transfer", {
  bankCode: Schema.optionalKey(Schema.String)
})

export type BankTransferPaymentMethod = typeof BankTransferPaymentMethod.Type

export const WalletRedirectPaymentMethod = Schema.TaggedStruct("wallet_redirect", {
  provider: Schema.String
})

export type WalletRedirectPaymentMethod = typeof WalletRedirectPaymentMethod.Type

export const PaymentMethod = Schema.Union([
  CardPaymentMethod,
  MobileMoneyPaymentMethod,
  BankTransferPaymentMethod,
  WalletRedirectPaymentMethod
])

export type PaymentMethod = typeof PaymentMethod.Type
