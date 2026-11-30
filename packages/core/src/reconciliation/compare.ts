import type { MismatchKind } from "@zepay/domain"

/**
 * What one system says about one record, flattened so two systems can be
 * compared without knowing each other's shapes. Every field is optional
 * because a provider's history may omit a fee or a currency.
 */
export interface RecordedSide {
  readonly status?: string | undefined
  readonly amountMinor?: bigint | undefined
  readonly currency?: string | undefined
  readonly feeMinor?: bigint | undefined
}

export const isBlankSide = (side: RecordedSide): boolean =>
  side.status === undefined &&
  side.amountMinor === undefined &&
  side.feeMinor === undefined

const amountDiffers = (zepay: RecordedSide, provider: RecordedSide): boolean => {
  if (zepay.amountMinor === undefined || provider.amountMinor === undefined) {
    return false
  }
  if (zepay.amountMinor !== provider.amountMinor) {
    return true
  }
  return (
    zepay.currency !== undefined &&
    provider.currency !== undefined &&
    zepay.currency !== provider.currency
  )
}

const feeDiffers = (zepay: RecordedSide, provider: RecordedSide): boolean => {
  if (provider.feeMinor === undefined) {
    return false
  }
  return (zepay.feeMinor ?? 0n) !== provider.feeMinor
}

/**
 * The differences between what Zepay recorded and what the provider says. A
 * blank side means the record only exists somewhere; two blank sides are two
 * missing records, which is not a comparison at all.
 */
export const compareSides = (
  zepay: RecordedSide,
  provider: RecordedSide
): ReadonlyArray<MismatchKind> => {
  const zepayBlank = isBlankSide(zepay)
  const providerBlank = isBlankSide(provider)
  if (zepayBlank && providerBlank) {
    return []
  }
  if (providerBlank) {
    return ["missing_at_provider"]
  }
  if (zepayBlank) {
    return ["missing_in_zepay"]
  }
  const kinds: Array<MismatchKind> = []
  if (
    zepay.status !== undefined &&
    provider.status !== undefined &&
    zepay.status !== provider.status
  ) {
    kinds.push("status_differs")
  }
  if (amountDiffers(zepay, provider)) {
    kinds.push("amount_differs")
  }
  if (feeDiffers(zepay, provider)) {
    kinds.push("fee_differs")
  }
  return kinds
}
