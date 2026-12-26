import { DurableObject } from "cloudflare:workers"
import { DateTime, Effect, Option, Schema } from "effect"
import type { WebhookEventName } from "@zepay/api-spec"
import {
  DomainError,
  IdGenerator,
  InvalidSubscriptionTransition,
  SubscriptionId,
  SubscriptionNotFound
} from "@zepay/domain"
import type { RenewalAttempt, Subscription, SubscriptionRecord, Timestamp } from "@zepay/domain"
import { transitionSubscription } from "@zepay/core"
import { projectSubscription } from "../db/subscriptions.ts"
import { subscriptionRecords } from "../telemetry/sellers.ts"
import { reporterOf } from "../telemetry/send.ts"
import { enqueueSubscriptionEvent } from "./webhooks.ts"
import {
  decodeRecord,
  encodeRecord,
  SubscriptionCommandSchema,
  SubscriptionResultSchema
} from "./protocol.ts"
import type { SubscriptionCommand } from "./protocol.ts"

const codecDomainError = Schema.toCodecJson(DomainError)
const decodeSubscriptionId = Schema.decodeUnknownSync(SubscriptionId)
const decodeCommand = Schema.decodeUnknownSync(SubscriptionCommandSchema)

const encodeError = (error: DomainError): string =>
  JSON.stringify(Schema.encodeSync(codecDomainError)(error))

const refusal = (error: DomainError) => ({ ok: false as const, error: encodeError(error) })

const isTransitionFailure = (
  value: Subscription | InvalidSubscriptionTransition
): value is InvalidSubscriptionTransition => "_tag" in value

type Outcome =
  | { readonly ok: true; readonly record: SubscriptionRecord }
  | { readonly ok: false; readonly error: string }

const paymentIdsOf = (record: SubscriptionRecord): ReadonlyArray<string> => [
  ...record.periods.flatMap((period) => (period.paymentId === undefined ? [] : [period.paymentId])),
  ...record.renewals.flatMap((renewal) =>
    renewal.paymentId === undefined ? [] : [renewal.paymentId]
  )
]

/**
 * One Durable Object per subscription. It owns the lifecycle, the paid
 * periods, the renewal attempts and the reminder log; the D1 projection is
 * written after every commit so the seller list and the sweeps read one view.
 */
export class SubscriptionDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS subscription_state (id TEXT PRIMARY KEY, record_json TEXT NOT NULL)"
    )
  }

  async execute(commandJson: string): Promise<string> {
    const command = decodeCommand(JSON.parse(commandJson))
    const result = await Effect.runPromise(
      this.#apply(command).pipe(Effect.provide(IdGenerator.layer))
    )
    return JSON.stringify(Schema.encodeSync(SubscriptionResultSchema)(result))
  }

  #id(): SubscriptionId {
    const name = this.ctx.id.name
    if (name === undefined) {
      throw new Error("a subscription Durable Object needs a named id")
    }
    return decodeSubscriptionId(name)
  }

  #read(id: SubscriptionId): Option.Option<SubscriptionRecord> {
    const row = this.ctx.storage.sql
      .exec<{ record_json: string }>(
        "SELECT record_json FROM subscription_state WHERE id = ?",
        id
      )
      .toArray()
      .at(0)
    return row === undefined ? Option.none() : Option.some(decodeRecord(row.record_json))
  }

  #write(record: SubscriptionRecord): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO subscription_state (id, record_json) VALUES (?, ?)
       ON CONFLICT (id) DO UPDATE SET record_json = excluded.record_json`,
      record.subscription.id,
      encodeRecord(record)
    )
  }

  #apply(command: SubscriptionCommand): Effect.Effect<Outcome, never, IdGenerator> {
    const id = this.#id()
    const read = (): Option.Option<SubscriptionRecord> => this.#read(id)
    const write = (record: SubscriptionRecord): void => this.#write(record)
    const missing = () => refusal(new SubscriptionNotFound({ subscriptionId: id }))
    const env = this.env

    const program: Effect.Effect<Outcome, never, IdGenerator> = Effect.gen(function* () {
      const ids = yield* IdGenerator
      const current = read()

      const commit = (
        record: SubscriptionRecord,
        at: Timestamp,
        names: ReadonlyArray<WebhookEventName>
      ): Effect.Effect<{ readonly ok: true; readonly record: SubscriptionRecord }> =>
        Effect.gen(function* () {
          write(record)
          yield* projectSubscription(env.DB, record)
          if (names.length > 0) {
            yield* enqueueSubscriptionEvent(
              { db: env.DB, ids, webhooksOut: env.WEBHOOKS_OUT },
              record.subscription,
              names,
              DateTime.formatIso(at)
            )
          }
          reporterOf(env)(async () => subscriptionRecords(record, names))
          return { ok: true as const, record }
        })

      switch (command._tag) {
        case "get": {
          return Option.match(current, {
            onNone: missing,
            onSome: (record) => ({ ok: true as const, record })
          })
        }
        case "start": {
          if (Option.isSome(current)) {
            const existing = current.value
            if (
              existing.subscription.state !== "incomplete" &&
              existing.subscription.firstPaymentId === command.paymentId
            ) {
              return { ok: true as const, record: existing }
            }
            return refusal(
              new InvalidSubscriptionTransition({
                from: existing.subscription.state,
                to: "active"
              })
            )
          }
          const createCommand = {
            _tag: "create_subscription" as const,
            subscriptionId: id,
            merchantId: command.merchantId,
            productId: command.productId,
            priceId: command.priceId,
            subscriberEmail: command.subscriberEmail,
            amount: command.amount,
            interval: command.interval,
            methodKind: command.methodKind,
            at: command.at
          }
          const created = transitionSubscription(
            Option.none(),
            command.cardToken === undefined
              ? createCommand
              : { ...createCommand, cardToken: command.cardToken }
          )
          if (isTransitionFailure(created)) {
            return refusal(created)
          }
          const active = transitionSubscription(Option.some(created), {
            _tag: "activate_subscription",
            at: command.at,
            paymentId: command.paymentId
          })
          if (isTransitionFailure(active)) {
            return refusal(active)
          }
          const record: SubscriptionRecord = {
            subscription: active,
            periods: [
              {
                subscriptionId: id,
                index: 1,
                startAt: active.currentPeriodStart,
                endAt: active.currentPeriodEnd,
                state: "paid",
                paymentId: command.paymentId
              }
            ],
            renewals: [],
            reminders: []
          }
          return yield* commit(record, command.at, ["subscription.created"])
        }
        case "renew": {
          if (Option.isNone(current)) {
            return missing()
          }
          const existing = current.value
          if (paymentIdsOf(existing).includes(command.paymentId)) {
            return { ok: true as const, record: existing }
          }
          const next = transitionSubscription(Option.some(existing.subscription), {
            _tag: "renew_subscription",
            at: command.at,
            paymentId: command.paymentId
          })
          if (isTransitionFailure(next)) {
            return refusal(next)
          }
          const renewal: RenewalAttempt = {
            id: `${id}:${next.periodIndex}:0`,
            subscriptionId: id,
            periodIndex: next.periodIndex,
            attempt: 0,
            state: "succeeded",
            paymentId: command.paymentId,
            createdAt: command.at
          }
          const record: SubscriptionRecord = {
            ...existing,
            subscription: next,
            periods: [
              ...existing.periods,
              {
                subscriptionId: id,
                index: next.periodIndex,
                startAt: next.currentPeriodStart,
                endAt: next.currentPeriodEnd,
                state: "paid",
                paymentId: command.paymentId
              }
            ],
            renewals: [...existing.renewals, renewal]
          }
          return yield* commit(record, command.at, ["subscription.renewed"])
        }
        case "miss": {
          if (Option.isNone(current)) {
            return missing()
          }
          const existing = current.value
          const wasPastDue = existing.subscription.state === "past_due"
          const next = transitionSubscription(Option.some(existing.subscription), {
            _tag: "miss_renewal",
            at: command.at
          })
          if (isTransitionFailure(next)) {
            return refusal(next)
          }
          const renewalId = `${id}:${next.periodIndex}:${command.attempt}`
          const renewalBase = {
            id: renewalId,
            subscriptionId: id,
            periodIndex: next.periodIndex,
            attempt: command.attempt,
            state: command.state,
            createdAt: command.at
          }
          const withPayment =
            command.paymentId === undefined
              ? renewalBase
              : { ...renewalBase, paymentId: command.paymentId }
          const renewal: RenewalAttempt =
            command.errorCode === undefined
              ? withPayment
              : { ...withPayment, errorCode: command.errorCode }
          const record: SubscriptionRecord = {
            ...existing,
            subscription: next,
            renewals: [...existing.renewals.filter((entry) => entry.id !== renewalId), renewal]
          }
          return yield* commit(record, command.at, wasPastDue ? [] : ["subscription.past_due"])
        }
        case "cancel": {
          if (Option.isNone(current)) {
            return missing()
          }
          const existing = current.value
          if (existing.subscription.state === "canceling") {
            return { ok: true as const, record: existing }
          }
          const next = transitionSubscription(Option.some(existing.subscription), {
            _tag: "cancel_subscription",
            at: command.at
          })
          if (isTransitionFailure(next)) {
            return refusal(next)
          }
          return yield* commit({ ...existing, subscription: next }, command.at, [
            "subscription.canceled"
          ])
        }
        case "end": {
          if (Option.isNone(current)) {
            return missing()
          }
          const existing = current.value
          if (existing.subscription.state === "ended") {
            return { ok: true as const, record: existing }
          }
          const next = transitionSubscription(Option.some(existing.subscription), {
            _tag: "end_subscription",
            at: command.at
          })
          if (isTransitionFailure(next)) {
            return refusal(next)
          }
          return yield* commit({ ...existing, subscription: next }, command.at, [
            "subscription.ended"
          ])
        }
        case "reminder": {
          if (Option.isNone(current)) {
            return missing()
          }
          const existing = current.value
          const reminders = [
            ...existing.reminders.filter(
              (entry) =>
                entry.periodIndex !== command.periodIndex || entry.kind !== command.kind
            ),
            {
              subscriptionId: id,
              periodIndex: command.periodIndex,
              kind: command.kind,
              sentAt: command.at
            }
          ]
          return yield* commit({ ...existing, reminders }, command.at, [])
        }
      }
    })
    return program
  }
}
