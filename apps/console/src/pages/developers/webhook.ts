import type { WebhookDelivery, WebhookDeliveryEventName, WebhookEndpoint, WebhookEventName } from "@zepay/api-spec"
import type { Tone } from "#domain/payment.ts"
import { whenOf } from "#domain/when.ts"
import { count } from "#domain/words.ts"

export const eventGroups = [
  {
    title: "Payments",
    events: [
      { name: "payment.succeeded", words: "A shopper paid" },
      { name: "payment.failed", words: "A payment failed" },
      { name: "payment.recovered", words: "A retry went through" },
      { name: "payment.refunded", words: "A shopper got money back" },
      { name: "payment.canceled", words: "A payment was cancelled" }
    ]
  },
  {
    title: "Subscriptions",
    events: [
      { name: "subscription.created", words: "Someone subscribed" },
      { name: "subscription.renewed", words: "A renewal was paid" },
      { name: "subscription.past_due", words: "A renewal is late" },
      { name: "subscription.canceled", words: "Someone cancelled" },
      { name: "subscription.ended", words: "A subscription ended" }
    ]
  },
  {
    title: "Payouts",
    events: [
      { name: "payout.succeeded", words: "A payout arrived" },
      { name: "payout.failed", words: "A payout failed" }
    ]
  },
  {
    title: "Reconciliation",
    events: [{ name: "reconciliation.mismatch_found", words: "The numbers differ" }]
  }
] as const satisfies ReadonlyArray<{ readonly title: string; readonly events: ReadonlyArray<{ readonly name: WebhookEventName; readonly words: string }> }>

export const everyEvent: ReadonlyArray<WebhookEventName> = eventGroups.flatMap((group) => group.events.map((event) => event.name))

const wordsByEvent: ReadonlyMap<string, string> = new Map(eventGroups.flatMap((group) => group.events.map((event) => [event.name, event.words])))

export const eventWords = (name: WebhookDeliveryEventName | undefined): string => (name === "webhook.test" ? "Test message" : (wordsByEvent.get(name ?? "") ?? "Message"))

export const listensTo = ({ events }: WebhookEndpoint): string => (events.length === everyEvent.length ? "Everything" : count(events.length, "event"))

export const isOn = (endpoint: WebhookEndpoint): boolean => endpoint.status === "enabled"

/** The address without the part that is the same everywhere. */
export const shortAddress = (url: string): string => url.replace(/^https:\/\//u, "")

interface Shown {
  readonly label: string
  readonly tone: Tone
}

export const deliveryStatus = ({ status, attempts, nextRetryAt }: WebhookDelivery): Shown => {
  switch (status) {
    case "succeeded":
      return { label: "Received", tone: "good" }
    case "pending":
      return { label: "Sending", tone: "wait" }
    case "failing":
      return { label: nextRetryAt === undefined ? "Trying again" : `Again ${whenOf(nextRetryAt).toLowerCase()}`, tone: "you" }
    case "failed":
      return { label: `Gave up after ${count(attempts, "try", "tries")}`, tone: "bad" }
  }
}

export const isMoving = (delivery: WebhookDelivery): boolean => delivery.status === "pending"
