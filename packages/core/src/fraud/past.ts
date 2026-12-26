import type { FraudCheckInput } from "@zepay/domain"

/** What the seller's earlier payments with the same card, phone or email turned out to be. */
export interface FraudPast {
  readonly fraud: number
  readonly disputed: number
  readonly refused: number
  /** The largest held payment the seller accepted from this card or phone, in this currency. */
  readonly approvedAmount: bigint | undefined
  /** Other tokens of the same card, so a blocked card stays blocked when it is typed again. */
  readonly cardTokens: ReadonlyArray<string>
}

export const noFraudPast: FraudPast = {
  fraud: 0,
  disputed: 0,
  refused: 0,
  approvedAmount: undefined,
  cardTokens: []
}

const repeatedFraudPoints = 90
const fraudPoints = 70
// A dispute can be about a late parcel, and a refusal is a guess, so either adds
// to other signs and never holds a payment alone.
const doubtPoints = 40

interface Signs {
  readonly points: number
  readonly reasons: ReadonlyArray<string>
}

export const pastReasons = (past: FraudPast): Signs => {
  if (past.fraud > 0) {
    return {
      points: past.fraud > 1 ? repeatedFraudPoints : fraudPoints,
      reasons: [
        past.fraud > 1
          ? `${past.fraud} earlier payments with this card, phone or email were fraud.`
          : "An earlier payment with this card, phone or email was fraud."
      ]
    }
  }
  const reasons = [
    ...(past.disputed > 0 ? ["An earlier payment with this card, phone or email was disputed."] : []),
    ...(past.refused > 0 ? ["You refused an earlier payment with this card, phone or email."] : [])
  ]
  return { points: reasons.length > 0 ? doubtPoints : 0, reasons }
}

/**
 * Whether the seller already looked at this card or phone and said yes. It
 * answers the country and amount signs they saw then, up to the amount they
 * accepted. An email alone earns no trust: anyone can type one.
 */
export const isTrusted = (input: FraudCheckInput, past: FraudPast): boolean =>
  past.fraud === 0 &&
  past.disputed === 0 &&
  past.approvedAmount !== undefined &&
  input.amount.amount <= past.approvedAmount
