import type { SubscriptionView } from "@zepay/api-spec"
import type { SubscriptionMethodKind, SubscriptionState } from "@zepay/domain"
import type { Tone } from "#domain/payment.ts"
import { dayWithin } from "#domain/when.ts"

const states = {
  incomplete: { label: "Not paid yet", tone: "wait" },
  active: { label: "Active", tone: "good" },
  past_due: { label: "Missed a payment", tone: "you" },
  canceling: { label: "Ending", tone: "quiet" },
  ended: { label: "Ended", tone: "quiet" }
} as const satisfies Record<SubscriptionState, { readonly label: string; readonly tone: Tone }>

export const stateOf = (subscription: Pick<SubscriptionView, "state">) => states[subscription.state]

/** What happens next, and when, in a few words. */
export const nextOf = (subscription: SubscriptionView): string => {
  const end = dayWithin(subscription.currentPeriodEnd)
  switch (subscription.state) {
    case "incomplete":
      return "Waiting for the first payment"
    case "active":
      return subscription.cancelAtPeriodEnd ? `Ends ${end}` : `Renews ${end}`
    case "past_due":
      return subscription.graceEndsAt === undefined ? `Was due ${end}` : `Ends ${dayWithin(subscription.graceEndsAt)} unless paid`
    case "canceling":
      return `Ends ${end}`
    case "ended":
      return `Ended ${end}`
  }
}

/** The same, said in full on the subscription itself. */
export const storyOf = (subscription: SubscriptionView): string => {
  const end = dayWithin(subscription.currentPeriodEnd)
  const linked = subscription.methodKind !== "card"
  switch (subscription.state) {
    case "incomplete":
      return "It starts when the first payment goes through."
    case "active":
      return linked ? `Paid until ${end}. We email a link to pay the next one.` : `Paid until ${end}. The next payment is taken from their card that day.`
    case "past_due":
      return `The payment due ${end} did not go through. ${linked ? "We emailed them a link to pay." : "We keep trying their card."}${
        subscription.graceEndsAt === undefined ? "" : ` The subscription ends ${dayWithin(subscription.graceEndsAt)} if it stays unpaid.`
      }`
    case "canceling":
      return `Paid until ${end}. Then it ends, and nothing more is charged.`
    case "ended":
      return `It ended ${end}. Nothing more is charged.`
  }
}

export const paysBy = {
  card: "Card, by itself",
  mobile_money: "Mobile money, from a link",
  bank_transfer: "Bank transfer, from a link",
  wallet_redirect: "Wallet, from a link"
} as const satisfies Record<SubscriptionMethodKind, string>

export const canCancel = (subscription: SubscriptionView): boolean =>
  !subscription.cancelAtPeriodEnd && subscription.state !== "canceling" && subscription.state !== "ended"
