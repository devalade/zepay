import type { CurrencyCode, PriceInterval, PriceType } from "@zepay/domain"

export interface Issue {
  readonly path: ReadonlyArray<string>
  readonly message: string
}

export interface CurrencyPriceDraft {
  readonly currency: CurrencyCode
  readonly amountMinor: bigint
}

const keyShape = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** The name a merchant's code calls a product or price by. It never looks like an ID and never holds a dot. */
export const keyIssues = (key: string | null | undefined): ReadonlyArray<Issue> =>
  key === null || key === undefined || (key.length <= 40 && keyShape.test(key))
    ? []
    : [{ path: ["key"], message: "must be 1 to 40 lowercase letters, digits and single hyphens, such as pro-yearly" }]

export interface PriceDraft {
  readonly type: PriceType
  readonly interval: PriceInterval | undefined
  readonly convertOtherCurrencies: boolean
  readonly currencyPrices: ReadonlyArray<CurrencyPriceDraft>
}

export const priceDraftIssues = (draft: PriceDraft): ReadonlyArray<Issue> => {
  const issues: Array<Issue> = []
  if (draft.type === "one_time" && draft.interval !== undefined) {
    issues.push({ path: ["interval"], message: "a one-time price has no interval" })
  }
  if (draft.type === "recurring" && draft.interval === undefined) {
    issues.push({ path: ["interval"], message: "a recurring price needs month or year" })
  }
  if (draft.currencyPrices.length === 0) {
    issues.push({ path: ["currency_prices"], message: "set at least one currency price" })
  }
  const seen = new Set<CurrencyCode>()
  for (const [index, entry] of draft.currencyPrices.entries()) {
    if (entry.amountMinor <= 0n) {
      issues.push({ path: ["currency_prices", String(index), "amount"], message: "must be greater than zero" })
    }
    if (seen.has(entry.currency)) {
      issues.push({ path: ["currency_prices", String(index), "currency"], message: `duplicates ${entry.currency}` })
    }
    seen.add(entry.currency)
  }
  return issues
}

export interface ProductDraft {
  readonly name: string
  readonly description: string | undefined
  readonly imageUrl: string | undefined
}

const HTTP_URL = /^https?:\/\/\S+$/u

export const productDraftIssues = (draft: ProductDraft): ReadonlyArray<Issue> => {
  const issues: Array<Issue> = []
  const name = draft.name.trim()
  if (name.length === 0) {
    issues.push({ path: ["name"], message: "must not be empty" })
  }
  if (name.length > 120) {
    issues.push({ path: ["name"], message: "must be at most 120 characters" })
  }
  if (draft.description !== undefined && draft.description.length > 2000) {
    issues.push({ path: ["description"], message: "must be at most 2000 characters" })
  }
  if (draft.imageUrl !== undefined && !HTTP_URL.test(draft.imageUrl)) {
    issues.push({ path: ["imageUrl"], message: "must be an http or https URL" })
  }
  return issues
}

/**
 * The first currency price a seller sets stays the main currency; replacing
 * the set keeps it while it is still there, otherwise the first new currency
 * takes over.
 */
export const mainCurrencyOf = (
  current: CurrencyCode | undefined,
  next: ReadonlyArray<CurrencyPriceDraft>
): CurrencyCode => {
  if (current !== undefined && next.some((entry) => entry.currency === current)) {
    return current
  }
  return next[0]?.currency ?? current ?? "USD"
}
