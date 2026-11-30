import { Schema } from "effect"
import { TokenId } from "../ids.ts"
import type { CurrencyCode } from "../money.ts"

export const mobileMoneyProviders = [
  "mtn",
  "orange",
  "mpesa",
  "moov",
  "wave",
  "celtiis",
  "togocom",
  "free",
  "airtel"
] as const

export const MobileMoneyProvider = Schema.Literals(mobileMoneyProviders)

export type MobileMoneyProvider = typeof MobileMoneyProvider.Type

/**
 * The networks a shopper can pick for a payment in each currency. A currency
 * missing here has no mobile money network on the checkout page.
 */
export const mobileMoneyProvidersByCurrency: Readonly<
  Partial<Record<CurrencyCode, ReadonlyArray<MobileMoneyProvider>>>
> = {
  XOF: ["mtn", "moov", "orange", "wave", "celtiis", "togocom", "free"],
  XAF: ["mtn", "orange", "airtel"],
  GHS: ["mtn", "airtel"],
  KES: ["mpesa", "airtel"],
  NGN: ["mtn"],
  RWF: ["mtn", "airtel"],
  UGX: ["mtn", "airtel"],
  ZMW: ["mtn", "airtel"]
}

export const mobileMoneyProvidersFor = (currency: CurrencyCode): ReadonlyArray<MobileMoneyProvider> =>
  mobileMoneyProvidersByCurrency[currency] ?? []

/** The provider the checkout page shows for a currency, keeping a valid pick the shopper already made. */
export const mobileMoneyProviderFor = (
  currency: CurrencyCode,
  provider: MobileMoneyProvider
): MobileMoneyProvider => {
  const offered = mobileMoneyProvidersFor(currency)
  return offered.includes(provider) ? provider : offered[0] ?? provider
}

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
