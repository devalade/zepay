import type { DeclineCode, Money, PaymentMethod } from "@zepay/domain"
import type { NetworkTokenUse, PayoutFailureCode } from "../protocol.ts"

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

const fnv = (value: string): number => {
  let hash = 0x81_1c_9d_c5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0
  }
  return hash
}

/**
 * A network token approves a little more often than the card itself. The draw
 * is a hash of the token reference and the amount, so a test with the same
 * token and amount always sees the same answer.
 */
const networkTokenApproves = (networkToken: NetworkTokenUse, amount: Money): boolean =>
  fnv(`${networkToken.tokenRef}:${amount.amount}`) % 5 === 0

/**
 * Magic amounts read the last four digits of the minor amount, so `500` and
 * `10_500` both trigger the same rule and a zero-exponent currency works too.
 * Amount rules win over the card rule: a declined amount declines whatever the
 * card is.
 */
export const outcomeOf = (
  amount: Money,
  paymentMethod: PaymentMethod,
  networkToken?: NetworkTokenUse
): SimulatorOutcome => {
  const digits = ((amount.amount % magicWindow) + magicWindow) % magicWindow
  switch (digits) {
    case 2n: {
      if (networkToken !== undefined && networkTokenApproves(networkToken, amount)) {
        return { _tag: "success" }
      }
      return {
        _tag: "decline",
        declineCode: "insufficient_funds",
        rawCode: "insufficient_funds",
        rawMessage: "Simulated decline: insufficient funds"
      }
    }
    case 500n:
      return { _tag: "unavailable" }
    case 408n:
      return { _tag: "timeout" }
    default:
      return isThreeDSecure(paymentMethod) ? { _tag: "requires_action" } : { _tag: "success" }
  }
}

export type SimulatorPayoutOutcome =
  | { readonly _tag: "success" }
  | { readonly _tag: "accepted" }
  | { readonly _tag: "reject"; readonly code: PayoutFailureCode }
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "timeout" }

/**
 * Payout magic amounts, read from the last four digits like the payment ones.
 * `2` is a wallet no network knows, `3` is the merchant's provider balance
 * being too low, `408` is a timeout after sending, and `7` accepts the payout
 * without settling it so a test can watch the processing state.
 */
export const payoutOutcomeOf = (amount: Money): SimulatorPayoutOutcome => {
  const digits = ((amount.amount % magicWindow) + magicWindow) % magicWindow
  switch (digits) {
    case 2n:
      return { _tag: "reject", code: "recipient_not_found" }
    case 3n:
      return { _tag: "reject", code: "insufficient_provider_balance" }
    case 4n:
      return { _tag: "reject", code: "payout_limit_exceeded" }
    case 7n:
      return { _tag: "accepted" }
    case 500n:
      return { _tag: "unavailable" }
    case 408n:
      return { _tag: "timeout" }
    default:
      return { _tag: "success" }
  }
}
