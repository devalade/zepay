import type { DeclineCode, Money, PaymentMethod } from "@zepay/domain"

export type SimulatorOutcome =
  | { readonly _tag: "success" }
  | { readonly _tag: "requires_action" }
  | {
      readonly _tag: "decline"
      readonly declineCode: DeclineCode
      readonly rawCode: string
      readonly rawMessage: string
    }
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "timeout" }

const magicWindow = 10_000n

const isThreeDSecure = (paymentMethod: PaymentMethod): boolean =>
  paymentMethod._tag === "card" && paymentMethod.token.toLowerCase().includes("3ds")

/**
 * Magic amounts read the last four digits of the minor amount, so `500` and
 * `10_500` both trigger the same rule and a zero-exponent currency works too.
 * Amount rules win over the card rule: a declined amount declines whatever the
 * card is.
 */
export const outcomeOf = (amount: Money, paymentMethod: PaymentMethod): SimulatorOutcome => {
  const digits = ((amount.amount % magicWindow) + magicWindow) % magicWindow
  switch (digits) {
    case 2n:
      return {
        _tag: "decline",
        declineCode: "insufficient_funds",
        rawCode: "insufficient_funds",
        rawMessage: "Simulated decline: insufficient funds"
      }
    case 500n:
      return { _tag: "unavailable" }
    case 408n:
      return { _tag: "timeout" }
    default:
      return isThreeDSecure(paymentMethod) ? { _tag: "requires_action" } : { _tag: "success" }
  }
}
