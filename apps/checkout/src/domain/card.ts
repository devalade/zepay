import { Option } from "effect"

const longestNumber = 19

export interface CardDraft {
  readonly number: string
  readonly expiry: string
  readonly cvc: string
  readonly holder: string
}

export type CardField = keyof CardDraft

export const emptyCard: CardDraft = { number: "", expiry: "", cvc: "", holder: "" }

export interface Today {
  readonly year: number
  readonly month: number
}

const digitsOf = (value: string, most: number): string => value.replaceAll(/\D/gu, "").slice(0, most)

/** What a field keeps of the text typed in it. */
export const typedInto = (field: CardField, value: string): string => {
  switch (field) {
    case "number":
      return digitsOf(value, longestNumber)
    case "expiry": {
      const digits = digitsOf(value, 4)
      return digits.length <= 2 ? digits : `${digits.slice(0, 2)}/${digits.slice(2)}`
    }
    case "cvc":
      return digitsOf(value, 4)
    case "holder":
      return value.slice(0, 64)
  }
}

/** The number in groups of four, as it is printed on the card. */
export const groupedNumber = (digits: string): string => digits.replaceAll(/(\d{4})(?=\d)/gu, "$1 ")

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

export interface Expiry {
  readonly month: number
  readonly year: number
}

export const parseExpiry = (value: string): Option.Option<Expiry> => {
  const match = /^(0[1-9]|1[0-2])\/([0-9]{2})$/u.exec(value.trim())
  return match === null ? Option.none() : Option.some({ month: Number(match[1]), year: 2000 + Number(match[2]) })
}

export const isExpired = (expiry: Expiry, today: Today): boolean =>
  expiry.year < today.year || (expiry.year === today.year && expiry.month < today.month)

export type CardProblems = Partial<Record<CardField, string>>

const numberProblem = (digits: string): string | undefined => {
  if (digits === "") {
    return "Enter the card number."
  }
  return luhn(digits) ? undefined : "This is not a card number. Check it once more."
}

const expiryProblem = (value: string, today: Today): string | undefined => {
  const expiry = Option.getOrUndefined(parseExpiry(value))
  if (expiry === undefined) {
    return "Enter it as MM/YY."
  }
  return isExpired(expiry, today) ? "This card has expired." : undefined
}

export const cardProblems = (card: CardDraft, today: Today): CardProblems => {
  const number = numberProblem(card.number)
  const expiry = expiryProblem(card.expiry, today)
  return {
    ...(number === undefined ? undefined : { number }),
    ...(expiry === undefined ? undefined : { expiry }),
    ...(card.cvc.length >= 3 ? undefined : { cvc: "Enter 3 or 4 digits." })
  }
}

export interface CardPayload {
  readonly number: string
  readonly expMonth: number
  readonly expYear: number
  readonly cvc: string
  readonly holderName?: string
}

/** The card as it is sent, or nothing while a field is wrong. */
export const cardPayload = (card: CardDraft, today: Today): CardPayload | undefined => {
  const expiry = Option.getOrUndefined(parseExpiry(card.expiry))
  if (expiry === undefined || Object.keys(cardProblems(card, today)).length > 0) {
    return undefined
  }
  const holderName = card.holder.trim()
  return {
    number: card.number,
    expMonth: expiry.month,
    expYear: expiry.year,
    cvc: card.cvc,
    ...(holderName === "" ? undefined : { holderName })
  }
}

export const cardBrandOf = (digits: string): string | undefined => {
  if (digits.startsWith("4")) {
    return "Visa"
  }
  if (/^(?:5[1-5]|2[2-7])/u.test(digits)) {
    return "Mastercard"
  }
  if (/^3[47]/u.test(digits)) {
    return "Amex"
  }
  return /^(?:506|650|628)/u.test(digits) ? "Verve" : undefined
}
