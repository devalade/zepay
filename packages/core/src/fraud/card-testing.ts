/** Card payments of one seller in the last hour. `unpaid` counts the declined ones and those still open. */
export interface CardTries {
  readonly card: { readonly unpaid: number }
  readonly address: { readonly unpaid: number; readonly paid: number }
  readonly seller: { readonly declined: number; readonly paid: number }
}

const cardLimit = 5
const addressLimit = 10
const attackLimit = 20
const limitUnderAttack = 2

/**
 * Why a card payment looks like someone testing stolen cards, if it does. An
 * attack on the seller only lowers the limits: refusing every card would let
 * an attacker close the seller's page.
 */
export const cardTestingReason = ({ card, address, seller }: CardTries): string | undefined => {
  const attacked = seller.declined >= attackLimit && seller.declined > seller.paid
  const attack = attacked ? "Someone is testing stolen cards on your pages. " : ""
  if (card.unpaid >= (attacked ? limitUnderAttack : cardLimit)) {
    return `${attack}This card was tried ${card.unpaid} times in the last hour without a payment.`
  }
  // Thousands of phones on a mobile network share one address, so an address
  // that also pays is a crowd, not a thief.
  if (address.unpaid >= (attacked ? limitUnderAttack : addressLimit) && address.unpaid > address.paid) {
    return `${attack}${address.unpaid} card payments from this internet address did not go through in the last hour.`
  }
  return undefined
}

const walletAddressLimit = 20
const walletAddressShare = 3

/**
 * Why a mobile money payment looks like someone sending prompts to strangers'
 * phones, if it does. Honest shoppers often let a prompt pass, and a whole
 * mobile network can share one address, so the bar is higher than for cards.
 */
export const walletTestingReason = ({ address }: Pick<CardTries, "address">): string | undefined =>
  address.unpaid >= walletAddressLimit && address.unpaid > address.paid * walletAddressShare
    ? `${address.unpaid} mobile money payments from this internet address were not paid in the last hour.`
    : undefined

const groupsInNetwork = 4
const groupsInAddress = 8

const groupsOf = (part: string): ReadonlyArray<string> => (part === "" ? [] : part.split(":"))

/**
 * What an internet address counts as. One home or server holds a whole IPv6
 * /64 and can change address inside it at will; an IPv4 address stays as it is.
 */
export const addressCountedAs = (address: string): string => {
  const plain = address.trim().toLowerCase()
  if (!plain.includes(":") || plain.includes(".")) {
    return plain
  }
  const [before = "", after = ""] = plain.split("::")
  const start = groupsOf(before)
  const end = groupsOf(after)
  const missing = plain.includes("::") ? Math.max(0, groupsInAddress - start.length - end.length) : 0
  const groups = [...start, ...Array.from({ length: missing }, () => "0"), ...end]
  return `${groups
    .slice(0, groupsInNetwork)
    .map((group) => group.replace(/^0+(?=.)/u, ""))
    .join(":")}::/64`
}
