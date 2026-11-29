/**
 * The seller's country comes from Cloudflare's request metadata, which is
 * absent in local workerd and in some automated clients. A two-letter code is
 * kept; anything else falls back to the same default a merchant row carries.
 */
export const countryFrom = (country: string | undefined): string =>
  country !== undefined && /^[A-Z]{2}$/u.test(country) ? country : "NG"
