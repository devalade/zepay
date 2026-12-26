import { formatMoney } from "@zepay/domain"
import type { MobileMoneyProvider, Money, PaymentMethod } from "@zepay/domain"
import type { Mail } from "../mail/mailer.ts"

export interface Receipt {
  readonly to: string
  readonly business: string
  readonly bought: string
  readonly amount: Money
  readonly method: PaymentMethod | undefined
  readonly paidAt: string
  readonly reference: string
  readonly test: boolean
}

const networkNames: Readonly<Record<MobileMoneyProvider, string>> = {
  mtn: "MTN",
  orange: "Orange",
  mpesa: "M-Pesa",
  moov: "Moov",
  wave: "Wave",
  celtiis: "Celtiis",
  togocom: "Togocom",
  free: "Free",
  airtel: "Airtel"
}

const paidWith = (method: PaymentMethod): string => {
  switch (method._tag) {
    case "card":
      return "Card"
    case "mobile_money":
      return `${networkNames[method.provider]} mobile money`
    case "bank_transfer":
      return "Bank transfer"
    case "wallet_redirect":
      return "Wallet"
    default: {
      const unreachable: never = method
      return unreachable
    }
  }
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

const oneLine = (value: string): string => value.replaceAll(/\s+/gu, " ").trim()

export const receiptMail = (receipt: Receipt): Mail => {
  const business = oneLine(receipt.business)
  const paragraphs: ReadonlyArray<ReadonlyArray<string>> = [
    [`You paid ${business}. This is your receipt.`],
    [
      oneLine(receipt.bought),
      `Amount: ${formatMoney(receipt.amount)}`,
      ...(receipt.method === undefined ? [] : [`Paid with: ${paidWith(receipt.method)}`]),
      `Date: ${receipt.paidAt.slice(0, 10)}`,
      `Reference: ${receipt.reference}`
    ]
  ]
  return {
    to: receipt.to,
    subject: `${receipt.test ? "Test: " : ""}Your receipt from ${business}`,
    text: paragraphs.map((lines) => lines.join("\n")).join("\n\n"),
    html: paragraphs.map((lines) => `<p>${lines.map(escapeHtml).join("<br>")}</p>`).join("")
  }
}
