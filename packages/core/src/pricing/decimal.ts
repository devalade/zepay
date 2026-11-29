import { Option } from "effect"

/**
 * A non-negative decimal held exactly as an integer and a power of ten, so a
 * rate never reaches a floating-point number and every conversion is
 * reproducible bit for bit.
 */
export interface Decimal {
  readonly units: bigint
  readonly scale: number
}

const DECIMAL_TEXT = /^(\d+)(?:\.(\d+))?$/u

export const parseDecimal = (text: string): Option.Option<Decimal> => {
  if (text.length > 40) {
    return Option.none()
  }
  const match = DECIMAL_TEXT.exec(text)
  if (match === null) {
    return Option.none()
  }
  const whole = match[1]
  const fraction = match[2] ?? ""
  if (whole === undefined || (whole === "0" && /^0*$/u.test(fraction))) {
    return Option.none()
  }
  return Option.some({ units: BigInt(whole + fraction), scale: fraction.length })
}

export const decimalText = (decimal: Decimal): string => {
  if (decimal.scale === 0) {
    return decimal.units.toString()
  }
  const digits = decimal.units.toString().padStart(decimal.scale + 1, "0")
  const whole = digits.slice(0, digits.length - decimal.scale)
  const fraction = digits.slice(digits.length - decimal.scale).replace(/0+$/u, "")
  return fraction.length === 0 ? whole : `${whole}.${fraction}`
}

export const powerOfTen = (exponent: number): bigint =>
  exponent <= 0 ? 1n : 10n ** BigInt(exponent)

/** Half-up division on non-negative magnitudes, the rounding money uses. */
export const divideRoundHalfUp = (numerator: bigint, denominator: bigint): bigint => {
  if (denominator <= 0n) {
    return 0n
  }
  const whole = numerator / denominator
  const remainder = numerator % denominator
  return remainder * 2n >= denominator ? whole + 1n : whole
}

export const gcd = (left: bigint, right: bigint): bigint => {
  let a = left < 0n ? -left : left
  let b = right < 0n ? -right : right
  while (b > 0n) {
    const next = a % b
    a = b
    b = next
  }
  return a
}

/**
 * The rate from one currency to another, derived from two quotes against the
 * snapshot's base. Cross rates therefore come through the base currency.
 */
export interface RateRatio {
  readonly numerator: bigint
  readonly denominator: bigint
}

export const makeRatio = (numerator: bigint, denominator: bigint): Option.Option<RateRatio> => {
  if (numerator <= 0n || denominator <= 0n) {
    return Option.none()
  }
  const divisor = gcd(numerator, denominator)
  return Option.some({ numerator: numerator / divisor, denominator: denominator / divisor })
}

/** The rate as text with at most twelve decimals, trailing zeros removed. */
export const ratioText = (ratio: RateRatio): string => {
  const scale = 12
  const scaled = divideRoundHalfUp(ratio.numerator * powerOfTen(scale), ratio.denominator)
  return decimalText({ units: scaled, scale })
}
