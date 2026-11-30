import type { IconName } from "@zepay/ui"

/** The six event families the console draws an icon for. */
export type EventFamily = "payment" | "refund" | "payout" | "subscription" | "recovery" | "reconciliation"

const familyIcons: Readonly<Record<EventFamily, IconName>> = {
  payment: "payments",
  refund: "refunds",
  payout: "banknote",
  subscription: "calendar",
  recovery: "reload",
  reconciliation: "chart"
}

const separatorAt = (name: string): number => {
  const dot = name.indexOf(".")
  return dot === -1 ? name.indexOf("_") : dot
}

const topicOf = (name: string): string => {
  const at = separatorAt(name)
  return at === -1 ? name : name.slice(0, at)
}

const actionOf = (name: string): string => {
  const at = separatorAt(name)
  return at === -1 ? "" : name.slice(at + 1)
}

/**
 * The family of a webhook event name (`payment.refunded`) or of a payment
 * event tag (`refund_recorded`). Recovery and refunds are payments too, so the
 * action decides those two.
 */
export const eventFamily = (name: string): EventFamily => {
  switch (topicOf(name)) {
    case "payout":
      return "payout"
    case "subscription":
      return "subscription"
    case "reconciliation":
      return "reconciliation"
    case "refund":
      return "refund"
    case "recovery":
      return "recovery"
    case "payment":
      switch (actionOf(name)) {
        case "refunded":
          return "refund"
        case "recovered":
          return "recovery"
        default:
          return "payment"
      }
    default:
      return "payment"
  }
}

export const eventIcon = (name: string): IconName => familyIcons[eventFamily(name)]
