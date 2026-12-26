/** `1 payment`, `2 payments`. */
export const count = (value: number, one: string, many = `${one}s`): string =>
  `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`

/** An id short enough to read aloud: `pay_…8F2K`. */
export const shortId = (id: string): string => {
  const at = id.indexOf("_")
  return at === -1 || id.length < 14 ? id : `${id.slice(0, at + 1)}…${id.slice(-4)}`
}

const names = new Map([
  ["mtn", "MTN"],
  ["mpesa", "M-Pesa"],
  ["card", "Card"],
  ["bank_transfer", "Bank transfer"],
  ["wallet_redirect", "Wallet"]
])

/** The name shoppers know a mobile money network or a payment method by. */
export const methodName = (id: string): string =>
  names.get(id) ?? `${id.charAt(0).toUpperCase()}${id.slice(1).replaceAll("_", " ")}`
