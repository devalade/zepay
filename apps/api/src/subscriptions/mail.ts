import { Clock, DateTime, Effect, Layer } from "effect"
import { fromMinor } from "@zepay/domain"
import type { RenewalReminderKind, SubscriptionRecord } from "@zepay/domain"
import { bindingsLayer } from "../env.ts"
import { escapeHtml } from "../mail/html.ts"
import { Mailer, MailerLive, deliverMail } from "../mail/mailer.ts"
import { markReminder } from "./service.ts"
import { signSubscriberToken, subscriberLink, subscriberLinkLifetimeMs } from "./links.ts"

const mailLayer = (env: Env): Layer.Layer<Mailer> =>
  MailerLive.pipe(Layer.provide(bindingsLayer(env)))

const subjectOf = (kind: RenewalReminderKind): string => {
  switch (kind) {
    case "before_due":
      return "Your subscription renews in 3 days"
    case "due":
      return "Your subscription payment is due"
    case "recovery_1":
    case "recovery_2":
    case "recovery_3":
      return "Your subscription payment is still due"
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

const bodyOf = (link: string, record: SubscriptionRecord, kind: RenewalReminderKind): string => {
  const subscription = record.subscription
  const amount = `${fromMinor(subscription.amount.amount, subscription.amount.currency)} ${subscription.amount.currency}`
  const due = DateTime.formatIso(subscription.currentPeriodEnd).slice(0, 10)
  const opening =
    kind === "before_due"
      ? `Your subscription of ${amount} renews on ${due}.`
      : `Your subscription of ${amount} was due on ${due}. You still have time to pay inside the grace period.`
  return [
    opening,
    "",
    `Pay or cancel here: ${link}`,
    "",
    "Canceling stops future renewals. The current period is not refunded."
  ].join("\n")
}

/**
 * Sends the renewal link a non-card subscriber must use, then records that the
 * reminder for this period and kind went out so the next sweep stays quiet.
 */
export const sendRenewalReminder = (
  env: Env,
  record: SubscriptionRecord,
  kind: RenewalReminderKind,
  at: string
) =>
  Effect.gen(function* () {
    const secret = env.VAULT_KEY ?? ""
    const now = yield* Clock.currentTimeMillis
    const token = yield* signSubscriberToken(
      secret,
      record.subscription.id,
      now + subscriberLinkLifetimeMs
    )
    const link = subscriberLink(env, token)
    const mailer = yield* Mailer
    yield* deliverMail(mailer, {
      to: record.subscription.subscriberEmail,
      subject: subjectOf(kind),
      text: bodyOf(link, record, kind),
      html: `<p>${escapeHtml(bodyOf(link, record, kind)).split("\n\n").join("</p><p>")}</p>`
    })
    return yield* markReminder(env, record.subscription.id, {
      periodIndex: record.subscription.periodIndex,
      kind,
      at
    })
  }).pipe(Effect.provide(mailLayer(env)))
