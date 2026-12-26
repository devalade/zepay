import type { Payout, PayoutState } from "@zepay/domain"
import { formatMoney } from "@zepay/domain"
import type { Step, Tone } from "#domain/payment.ts"

const states = {
  pending: { label: "Waiting", tone: "wait" },
  processing: { label: "On its way", tone: "wait" },
  succeeded: { label: "Arrived", tone: "good" },
  failed: { label: "Failed", tone: "bad" }
} as const satisfies Record<PayoutState, { readonly label: string; readonly tone: Tone }>

export const stateOf = (payout: Pick<Payout, "state">) => states[payout.state]

export const isMoving = (payout: Pick<Payout, "state">): boolean => payout.state === "pending" || payout.state === "processing"

export const recipientOf = ({ recipient }: Pick<Payout, "recipient">): string => recipient.name ?? recipient.phoneNumber

const reasons: ReadonlyMap<string, string> = new Map([
  ["recipient_not_found", "No wallet has this number on this network."],
  ["insufficient_provider_balance", "The balance at the provider was too low."],
  ["payout_limit_exceeded", "The amount is over the provider's limit."],
  ["payouts_not_allowed", "The provider has not turned payouts on for this account."],
  ["invalid_recipient", "The provider did not accept this number."],
  ["provider_unavailable", "The provider was not answering."],
  ["processing_error", "Something went wrong at the provider."],
  ["no_eligible_connector", "No provider could send it."]
])

export const reasonOf = (code: string | undefined): string => (code === undefined ? undefined : reasons.get(code)) ?? "The provider gave no clear reason."

const fixes: ReadonlyMap<string, string> = new Map([
  ["recipient_not_found", "Check the number and the network, then send it again."],
  ["invalid_recipient", "Check the number and the network, then send it again."],
  ["insufficient_provider_balance", "Add money at the provider, then send it again."],
  ["payout_limit_exceeded", "Send it in smaller amounts."],
  ["payouts_not_allowed", "Ask the provider to turn payouts on."],
  ["no_eligible_connector", "Turn on a provider that sends to this network."]
])

/** Why it failed and what to do, in two sentences. */
export const failureOf = (payout: Payout): string =>
  `${reasonOf(payout.failureReason)} ${(payout.failureReason === undefined ? undefined : fixes.get(payout.failureReason)) ?? "You can send it again."}`

export const storyOf = (payout: Payout, nameOf: (id: string) => string): ReadonlyArray<Step> => {
  const refused = payout.attempts.flatMap((attempt, index): ReadonlyArray<Step> =>
    attempt.result === "rejected" && (payout.state !== "failed" || index < payout.attempts.length - 1)
      ? [{ id: attempt.id, title: `${nameOf(attempt.connectorAccountId)} refused it`, note: reasonOf(attempt.reason), at: attempt.updatedAt, tone: "quiet" }]
      : []
  )
  const last = payout.attempts.at(-1)
  const end: ReadonlyArray<Step> =
    payout.state === "succeeded"
      ? [{ id: "end", title: "Arrived", at: payout.updatedAt, tone: "good" }]
      : payout.state === "failed"
        ? [{ id: "end", title: "Failed", note: failureOf(payout), at: payout.updatedAt, tone: "bad" }]
        : last === undefined
          ? []
          : [{ id: "end", title: `${nameOf(last.connectorAccountId)} is sending it`, at: last.createdAt, tone: "wait" }]
  return [{ id: "start", title: `You sent ${formatMoney(payout.amount)}`, at: payout.createdAt, tone: "quiet" }, ...refused, ...end]
}
