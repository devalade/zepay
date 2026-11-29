import { Validation } from "@effect/ui"
import { Option, Redacted, Schema } from "effect"

export const cardNumberLength = 19

export const cardDigits = (value: string): string =>
  value.replaceAll(/\D/g, "").slice(0, cardNumberLength)

export const luhn = (digits: string): boolean => {
  if (digits.length < 12) {
    return false
  }
  let sum = 0
  let doubled = false
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const digit = digits.charCodeAt(index) - 48
    if (doubled) {
      const twice = digit * 2
      sum += twice > 9 ? twice - 9 : twice
    } else {
      sum += digit
    }
    doubled = !doubled
  }
  return sum % 10 === 0
}

const expiryPattern = /^(0[1-9]|1[0-2])\/([0-9]{2})$/

export interface Expiry {
  readonly month: number
  readonly year: number
}

export interface Today {
  readonly year: number
  readonly month: number
}

export const parseExpiry = (value: string): Option.Option<Expiry> => {
  const match = expiryPattern.exec(value.trim())
  if (match === null) {
    return Option.none()
  }
  const month = Number(match[1])
  const year = Number(match[2])
  return Option.some({ month, year: 2000 + year })
}

export const isExpired = (expiry: Expiry, today: Today): boolean =>
  expiry.year < today.year || (expiry.year === today.year && expiry.month < today.month)

export interface CardPayload {
  readonly number: string
  readonly expMonth: number
  readonly expYear: number
  readonly cvc: string
  readonly holderName: string
}

export const cardPayload = (values: {
  readonly number: Redacted.Redacted<string>
  readonly expiry: string
  readonly cvc: Redacted.Redacted<string>
  readonly holder: string
}): Option.Option<CardPayload> =>
  Option.map(parseExpiry(values.expiry), (expiry) => ({
    number: Redacted.value(values.number),
    expMonth: expiry.month,
    expYear: expiry.year,
    cvc: Redacted.value(values.cvc),
    holderName: values.holder.trim()
  }))

const build = (today: Today) =>
  Validation.make({
    number: {
      value: Schema.Redacted(Schema.String),
      required: "Card number is required",
      rules: [
        [(value) => cardDigits(Redacted.value(value)).length >= 12, "A card number has at least 12 digits"],
        [(value) => luhn(cardDigits(Redacted.value(value))), "This card number is not valid"]
      ]
    },
    expiry: {
      required: "Expiry date is required",
      rules: [
        [(value) => Option.isSome(parseExpiry(value)), "Use the MM/YY format"],
        [
          (value) => {
            const parsed = parseExpiry(value)
            return Option.isNone(parsed) || !isExpired(parsed.value, today)
          },
          "This card has expired"
        ]
      ]
    },
    cvc: {
      value: Schema.Redacted(Schema.String),
      required: "Security code is required",
      rules: [[(value) => /^[0-9]{3,4}$/.test(Redacted.value(value)), "Three or four digits"]]
    },
    holder: {
      rules: [[(value) => value.trim().length <= 64, "At most 64 characters"]]
    }
  }, { mode: "onChange", errors: "all" })

export type CardValidation = ReturnType<typeof build>

const cache = new Map<string, CardValidation>()

export const cardValidation = (today: Today): CardValidation => {
  const key = `${today.year}-${today.month}`
  const cached = cache.get(key)
  if (cached !== undefined) {
    return cached
  }
  const built = build(today)
  cache.set(key, built)
  return built
}

// Every instance has the same shape, so the Model's schema can come from one
// of them; each instance only differs in the month its expiry rule compares to.
export const CardState = cardValidation({ year: 2000, month: 1 }).State

export type CardStateValue = typeof CardState.Type

export const emptyCard = (): typeof CardState.Type =>
  cardValidation({ year: 2000, month: 1 }).init({
    number: Redacted.make(""),
    expiry: "",
    cvc: Redacted.make(""),
    holder: ""
  })

export const phoneDigits = (value: string): string => value.replaceAll(/[^\d]/g, "")

export const phoneProblem = (value: string): Option.Option<string> => {
  const digits = phoneDigits(value)
  return digits.length >= 9 && digits.length <= 15 ? Option.none() : Option.some("Enter a mobile number with 9 to 15 digits")
}
