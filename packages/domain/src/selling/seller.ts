/**
 * The country a seller signed up from, as Cloudflare reports it. Anything that
 * is not a two-letter code falls back to the platform default, so a merchant
 * row always carries a country and the payment page always has one to read.
 */
export const sellerCountryFrom = (reported: string | undefined): string =>
  reported !== undefined && /^[A-Z]{2}$/u.test(reported) ? reported : "NG"
