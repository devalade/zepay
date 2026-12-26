import type { PaymentMethodKind } from "@zepay/api-spec"
import type { CurrencyCode, MobileMoneyProvider, PaymentMethod } from "@zepay/domain"
import { mobileMoneyProvidersFor } from "@zepay/domain"

const networkNames: Record<MobileMoneyProvider, string> = {
  mtn: "MTN",
  orange: "Orange Money",
  mpesa: "M-Pesa",
  moov: "Moov Money",
  wave: "Wave",
  celtiis: "Celtiis Cash",
  togocom: "Togocom",
  free: "Free Money",
  airtel: "Airtel Money"
}

export const networkName = (network: MobileMoneyProvider): string => networkNames[network]

export const pickable = ["card", "mobile_money", "bank_transfer"] as const

/** A way to pay that this page has a form for. */
export type Way = (typeof pickable)[number]

export const isWay = (value: unknown): value is Way => pickable.some((way) => way === value)

/** The ways a shopper can pay in this currency, in the order they are shown. */
export const waysIn = (methods: ReadonlyArray<PaymentMethodKind>, currency: CurrencyCode): ReadonlyArray<Way> =>
  pickable.filter((way) => methods.includes(way) && (way !== "mobile_money" || mobileMoneyProvidersFor(currency).length > 0))

export const wayName = (way: Way): string => {
  switch (way) {
    case "card":
      return "Card"
    case "mobile_money":
      return "Mobile money"
    case "bank_transfer":
      return "Bank"
  }
}

export const methodText = (method: PaymentMethod): string => {
  switch (method._tag) {
    case "card":
      return "the card you gave the seller"
    case "mobile_money":
      return `${networkName(method.provider)}, ${method.phoneNumber}`
    case "bank_transfer":
      return "a bank transfer"
    case "wallet_redirect":
      return method.provider
  }
}

const phoneExamples: Partial<Record<CurrencyCode, string>> = {
  XOF: "+229 01 97 12 34 56",
  XAF: "+237 6 71 23 45 67",
  GHS: "+233 24 123 4567",
  KES: "+254 712 345 678",
  NGN: "+234 803 123 4567",
  RWF: "+250 788 123 456",
  UGX: "+256 772 123 456",
  ZMW: "+260 966 123 456"
}

export const phoneExample = (currency: CurrencyCode): string => phoneExamples[currency] ?? "+229 01 97 12 34 56"

export const phoneProblem = (typed: string): string | undefined => {
  const digits = typed.replaceAll(/\D/gu, "")
  if (digits === "") {
    return "Enter the number of your mobile money account."
  }
  return digits.length >= 9 && digits.length <= 15 ? undefined : "This number is not complete."
}
