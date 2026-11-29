import { Effect, Schema } from "effect"
import type { CardDetails } from "@zepay/api-spec"
import { ValidationFailed } from "@zepay/domain"
import type { ValidationIssue } from "@zepay/domain"

export const cardBrands = ["visa", "mastercard", "amex", "discover", "verve", "unknown"] as const

export const CardBrand = Schema.Literals(cardBrands)

export type CardBrand = typeof CardBrand.Type

/**
 * What the vault stores and hands back to the payment path. The PAN and CVC
 * live only inside the sealed ciphertext, never on a response body or a log
 * line.
 */
export const Card = Schema.Struct({
  number: Schema.String,
  expMonth: Schema.Int,
  expYear: Schema.Int,
  cvc: Schema.String,
  holderName: Schema.optionalKey(Schema.String),
  brand: CardBrand,
  last4: Schema.String
})

export type Card = typeof Card.Type

const spacing = /[\s-]/g

const digitsOf = (number: string): string => number.replaceAll(spacing, "")

const isDigits = (value: string): boolean => {
  if (value.length === 0) {
    return false
  }
  for (const character of value) {
    if (character < "0" || character > "9") {
      return false
    }
  }
  return true
}

const luhnHolds = (digits: string): boolean => {
  let sum = 0
  let doubled = false
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const value = Number(digits.charAt(index)) * (doubled ? 2 : 1)
    sum += value > 9 ? value - 9 : value
    doubled = !doubled
  }
  return sum % 10 === 0
}

const prefixBetween = (digits: string, length: number, low: number, high: number): boolean => {
  const value = Number(digits.slice(0, length))
  return value >= low && value <= high
}

const brandRules: ReadonlyArray<{
  readonly brand: CardBrand
  readonly matches: (digits: string) => boolean
}> = [
  {
    brand: "amex",
    matches: (digits) => digits.startsWith("34") || digits.startsWith("37")
  },
  {
    brand: "visa",
    matches: (digits) => digits.startsWith("4")
  },
  {
    brand: "mastercard",
    matches: (digits) => prefixBetween(digits, 2, 51, 55) || prefixBetween(digits, 4, 2221, 2720)
  },
  {
    brand: "discover",
    matches: (digits) =>
      digits.startsWith("6011") ||
      digits.startsWith("65") ||
      prefixBetween(digits, 3, 644, 649) ||
      prefixBetween(digits, 6, 622_126, 622_925)
  },
  {
    brand: "verve",
    matches: (digits) =>
      prefixBetween(digits, 6, 506_099, 506_198) || prefixBetween(digits, 6, 650_002, 650_027)
  }
]

export const brandOf = (digits: string): CardBrand =>
  brandRules.find((rule) => rule.matches(digits))?.brand ?? "unknown"

const yearOf = (at: string): number => Number(at.slice(0, 4))

const monthOf = (at: string): number => Number(at.slice(5, 7))

const issuesOf = (details: CardDetails, digits: string, at: string): ReadonlyArray<ValidationIssue> => {
  const issues: Array<ValidationIssue> = []
  if (digits.length < 12 || digits.length > 19 || !isDigits(digits)) {
    issues.push({ path: ["card", "number"], message: "must be 12 to 19 digits" })
  } else if (!luhnHolds(digits)) {
    issues.push({ path: ["card", "number"], message: "failed the luhn check" })
  }
  if (details.expMonth < 1 || details.expMonth > 12) {
    issues.push({ path: ["card", "expMonth"], message: "must be between 1 and 12" })
  }
  const expired =
    details.expYear < yearOf(at) ||
    (details.expYear === yearOf(at) && details.expMonth < monthOf(at))
  if (expired) {
    issues.push({ path: ["card", "expYear"], message: "the card has expired" })
  }
  if (details.cvc.length < 3 || details.cvc.length > 4 || !isDigits(details.cvc)) {
    issues.push({ path: ["card", "cvc"], message: "must be 3 or 4 digits" })
  }
  if (details.holderName !== undefined && details.holderName.trim().length === 0) {
    issues.push({ path: ["card", "holderName"], message: "must not be blank" })
  }
  return issues
}

export const parseCard = Effect.fn("vault.parseCard")(function* (
  details: CardDetails,
  at: string
): Effect.fn.Return<Card, ValidationFailed> {
  const digits = digitsOf(details.number)
  const [firstIssue, ...restIssues] = issuesOf(details, digits, at)
  if (firstIssue !== undefined) {
    return yield* Effect.fail(new ValidationFailed({ issues: [firstIssue, ...restIssues] }))
  }
  const card = {
    number: digits,
    expMonth: details.expMonth,
    expYear: details.expYear,
    cvc: details.cvc,
    brand: brandOf(digits),
    last4: digits.slice(-4)
  }
  const held = details.holderName === undefined ? card : { ...card, holderName: details.holderName }
  return yield* Schema.decodeUnknownEffect(Card)(held).pipe(Effect.orDie)
})
