import { Clock, Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorInvalidRequest,
  IdempotencyConflict,
  InsufficientProviderBalance,
  MerchantId as MerchantIdSchema,
  MerchantNotFound,
  NoEligibleConnector,
  PayoutId as PayoutIdSchema,
  PayoutLimitExceeded,
  PayoutNotAllowed,
  PayoutNotFound,
  PayoutRejected,
  RecipientNotFound,
  ValidationFailed
} from "@zepay/domain"
import type {
  ConnectorAccountId,
  ConnectorError,
  DomainError,
  Payout,
  PayoutAttempt,
  PayoutEvent,
  PayoutId,
  Timestamp
} from "@zepay/domain"
import {
  CountryCode as RoutingCountry,
  RoutingCapabilities as RoutingCapabilitiesSchema,
  admitBreakerProbe,
  closedBreaker,
  banditSettings,
  feeFor,
  foldPayout,
  observeOutcome,
  planRoute,
  earlierTryOf,
  retryReason,
  postPayout,
  recordBreakerOutcome,
  routingKeyId,
  routingKeyOf,
  statsFor,
  transitionPayout
} from "@zepay/core"
import type {
  BreakerState,
  EarlierTry,
  PayoutRecord,
  RoutingAccount,
  RoutingKey,
  RoutingStat
} from "@zepay/core"
import { CountryCode as ConnectorCountryCode, connectorReference } from "@zepay/connectors"
import type { ConnectorShape, PayoutFailureCode, PayoutRequest, PayoutResult, PayoutSyncRequest } from "@zepay/connectors"
import { PayoutCreateRequest } from "@zepay/api-spec"
import { accountById, enabledAccounts, feeScheduleOf } from "../db/connector-accounts.ts"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import { findMerchant } from "../db/merchants.ts"
import { routingConfigOf } from "../db/routing.ts"
import { insertEntries } from "../db/ledger.ts"
import { projectPayout, projectPayoutReferences } from "../db/payouts.ts"
import { insertNamedEvent } from "../db/webhooks.ts"
import { enqueueNamedDeliveries } from "../webhooks/outbound.ts"
import { toValidationFailed } from "../validation.ts"
import type { Mutable } from "../optional.ts"
import { encodeError } from "../payments/protocol.ts"
import type { DoResult } from "../payments/protocol.ts"
import { decodeSnapshot, encodeAccountIds, encodePatch } from "../payments/protocol.ts"
import type { RouterStatsStub } from "../payments/protocol.ts"
import type { PayoutDeps } from "./deps.ts"
import type { PayoutDoCommand } from "./store.ts"
import { encodePayout } from "./store.ts"

const fail = (error: DomainError): DoResult => ({ ok: false, error: encodeError(error) })

const respond = (status: number, body: string): DoResult => ({ ok: true, status, body })

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  input: unknown
): Effect.Effect<S["Type"], ValidationFailed> =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(toValidationFailed))

const decodeJson = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  json: string
): Effect.Effect<S["Type"], ValidationFailed> =>
  Effect.flatMap(
    Effect.try({
      try: () => JSON.parse(json) as unknown,
      catch: () =>
        new ValidationFailed({ issues: [{ path: [], message: "request body is not valid JSON" }] })
    }),
    (parsed) => decode(schema, parsed)
  )

const encodeTimestamp = Schema.encodeSync(Schema.DateTimeUtcFromString)

const callStats = <A>(label: string, run: () => Promise<A>): Effect.Effect<A> =>
  Effect.tryPromise({ try: run, catch: (cause) => new Error(`${label}: ${String(cause)}`) }).pipe(Effect.orDie)

const readSnapshot = (stats: RouterStatsStub, accountIds: ReadonlyArray<string>) =>
  Effect.flatMap(
    callStats("router_stats.snapshot", () => stats.snapshot(encodeAccountIds(accountIds))),
    (json) => Effect.sync(() => decodeSnapshot(json))
  )

const commitStats = (
  routerStats: RouterStatsStub,
  stats: ReadonlyMap<string, RoutingStat>,
  breakers: ReadonlyMap<string, BreakerState>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (stats.size === 0 && breakers.size === 0) {
      return
    }
    const breakerRecord: Record<string, BreakerState> = {}
    for (const [key, value] of breakers) {
      breakerRecord[key] = value
    }
    yield* callStats("router_stats.commit", () =>
      routerStats.commit(encodePatch({ stats: [...stats.values()], breakers: breakerRecord }))
    )
  })

const observe = (
  stats: Map<string, RoutingStat>,
  key: RoutingKey,
  outcome: "success" | "failure"
): void => {
  const before = statsFor([...stats.values()], key, banditSettings)
  stats.set(routingKeyId(key), observeOutcome({ key, stats: before }, outcome, banditSettings))
}

const routingAccountOf = (row: ConnectorAccountRow): Effect.Effect<RoutingAccount> =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(RoutingCapabilitiesSchema))(row.capabilities_json).pipe(
    Effect.map((capabilities) => {
      const schedule = feeScheduleOf(row)
      return {
        connectorAccountId: row.id,
        enabled: row.status === "enabled",
        capabilities,
        breaker: closedBreaker,
        ...(schedule === undefined ? undefined : { feeSchedule: schedule })
      }
    }),
    Effect.orDie
  )

const payoutFailureOf = (code: PayoutFailureCode): DomainError => {
  switch (code) {
    case "recipient_not_found":
    case "invalid_recipient":
      return new RecipientNotFound({})
    case "insufficient_provider_balance":
      return new InsufficientProviderBalance({})
    case "payout_limit_exceeded":
      return new PayoutLimitExceeded({})
    case "payouts_not_allowed":
      return new PayoutNotAllowed({})
    case "provider_unavailable":
    case "processing_error":
    case "unknown":
      return new PayoutRejected({ reason: code })
  }
}

/** Only a refusal before acceptance may move a payout to another account. */
const failoverAllowed = (error: ConnectorError): boolean => {
  switch (error._tag) {
    case "ConnectorAuthFailed":
    case "ConnectorInvalidRequest":
      return true
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorRateLimited":
    case "ConnectorUnexpectedResponse":
    case "ConnectorDeclined":
      return false
  }
}

const rejectionOf = (error: ConnectorError): PayoutFailureCode => {
  switch (error._tag) {
    case "ConnectorAuthFailed":
      return "unknown"
    case "ConnectorInvalidRequest":
      return error.field === "amount" ? "payout_limit_exceeded" : "invalid_recipient"
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorRateLimited":
    case "ConnectorUnexpectedResponse":
    case "ConnectorDeclined":
      return "unknown"
  }
}

const stateOf = (deps: PayoutDeps): Option.Option<PayoutRecord> => foldPayout(deps.store.events())

const enqueuePayoutWebhook = (
  deps: PayoutDeps,
  payout: Payout,
  name: "payout.succeeded" | "payout.failed",
  at: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const eventId = yield* deps.ids.eventId()
    yield* insertNamedEvent(deps.db, {
      eventId,
      merchantId: payout.merchantId,
      type: name,
      dataJson: encodePayout(payout),
      at
    })
    yield* enqueueNamedDeliveries(
      { db: deps.db, ids: deps.ids, webhooksOut: deps.webhooksOut },
      payout.merchantId,
      eventId,
      [name],
      at
    )
  })

/**
 * Appends the events, then refreshes the D1 read models, the ledger and the
 * merchant webhooks. The append is the commit point; a projection failure is
 * logged and repaired by the next write, never turned into a failed payout.
 */
const commit = (
  deps: PayoutDeps,
  after: Payout,
  events: ReadonlyArray<PayoutEvent>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Effect.sync(() => deps.store.appendEvents(events))
    for (const event of events) {
      yield* insertEntries(deps.db, postPayout(event, after), encodeTimestamp(event.occurredAt))
      if (event._tag === "payout_succeeded" || event._tag === "payout_failed") {
        yield* enqueuePayoutWebhook(
          deps,
          after,
          event._tag === "payout_succeeded" ? "payout.succeeded" : "payout.failed",
          encodeTimestamp(event.occurredAt)
        )
      }
    }
    yield* projectPayout(deps.db, after)
    yield* projectPayoutReferences(
      deps.db,
      after.merchantId,
      after.id,
      deps.store.references(),
      encodeTimestamp(after.updatedAt)
    )
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError(`payout projection failed: ${String(cause)}`), undefined)
    )
  )

const mutate = (
  deps: PayoutDeps,
  stamp: { readonly idempotencyKey: string; readonly requestHash: string; readonly now: string },
  run: Effect.Effect<DoResult, DomainError, HttpClient.HttpClient>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const existing = deps.store.idempotency(stamp.idempotencyKey)
    if (existing !== undefined) {
      if (existing.requestHash !== stamp.requestHash) {
        return fail(new IdempotencyConflict({ key: stamp.idempotencyKey }))
      }
      return respond(existing.status, existing.body)
    }
    const outcome = yield* Effect.result(run)
    if (outcome._tag === "Failure") {
      return fail(outcome.failure)
    }
    if (outcome.success.ok) {
      deps.store.saveIdempotency(stamp.idempotencyKey, {
        requestHash: stamp.requestHash,
        status: outcome.success.status,
        body: outcome.success.body,
        createdAt: stamp.now
      })
    }
    return outcome.success
  })

interface Envelope {
  readonly payoutId: PayoutId
  readonly eventId: PayoutEvent["eventId"]
  readonly occurredAt: Timestamp
}

const apply = (
  deps: PayoutDeps,
  current: Option.Option<PayoutRecord>,
  payoutId: PayoutId,
  at: Timestamp,
  build: (base: Envelope) => Parameters<typeof transitionPayout>[1]
): Effect.Effect<PayoutRecord, DomainError> =>
  Effect.gen(function* () {
    const base: Envelope = {
      payoutId,
      eventId: yield* deps.ids.eventId(),
      occurredAt: at
    }
    const [next, events] = yield* transitionPayout(current, build(base))
    yield* commit(deps, next.payout, events)
    return next
  })

const recordAttempt = (
  deps: PayoutDeps,
  current: PayoutRecord,
  attempt: PayoutAttempt,
  at: Timestamp
): Effect.Effect<PayoutRecord, DomainError> =>
  apply(deps, Option.some(current), current.payout.id, at, (base) => ({
    _tag: "record_payout_attempt",
    ...base,
    attempt
  }))

const settleSucceeded = (
  deps: PayoutDeps,
  current: PayoutRecord,
  at: Timestamp,
  fee: Payout["fee"]
): Effect.Effect<PayoutRecord, DomainError> =>
  apply(deps, Option.some(current), current.payout.id, at, (base) =>
    fee === undefined
      ? { _tag: "settle_payout_succeeded", ...base }
      : { _tag: "settle_payout_succeeded", ...base, fee }
  )

const settleFailed = (
  deps: PayoutDeps,
  current: PayoutRecord,
  at: Timestamp,
  failureReason: string,
  error: DomainError | undefined
): Effect.Effect<PayoutRecord, DomainError> =>
  apply(deps, Option.some(current), current.payout.id, at, (base) =>
    error === undefined
      ? { _tag: "settle_payout_failed", ...base, failureReason }
      : { _tag: "settle_payout_failed", ...base, failureReason, error }
  )

const payoutsAllowed = (row: ConnectorAccountRow): boolean => {
  if (row.capabilities_json === "") {
    return false
  }
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(RoutingCapabilitiesSchema))(
    row.capabilities_json
  )
  return Option.match(decoded, {
    onNone: () => false,
    onSome: (capabilities) => capabilities.payouts !== undefined
  })
}

const create = (
  deps: PayoutDeps,
  command: Extract<PayoutDoCommand, { readonly _tag: "create" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  mutate(deps, command, Effect.gen(function* () {
    const request = yield* decodeJson(PayoutCreateRequest, command.request)
    const payoutId = yield* decode(PayoutIdSchema, command.payoutId)
    const merchantId = yield* decode(MerchantIdSchema, command.merchantId)
    const at = yield* decode(Schema.DateTimeUtcFromString, command.now)
    const created = yield* apply(deps, Option.none(), payoutId, at, (base) => ({
      _tag: "create_payout",
      ...base,
      merchantId,
      amount: request.amount,
      recipient: request.recipient,
      ...(request.reason === undefined ? undefined : { reason: request.reason })
    }))

    const merchant = yield* findMerchant(deps.db, merchantId)
    if (merchant === undefined) {
      return yield* new MerchantNotFound()
    }
    const keyMode = command.keyMode ?? "test"
    const enabled = yield* enabledAccounts(deps.db, merchantId)
    const rows = enabled.filter(
      (row) => payoutsAllowed(row) && (keyMode === "test" || row.connector !== "simulator")
    )
    if (rows.length === 0) {
      yield* settleFailed(deps, created, at, "no_eligible_connector", new NoEligibleConnector())
      return yield* new NoEligibleConnector()
    }
    const config = yield* routingConfigOf(deps.db, merchantId)
    const routerStats = deps.routerStats(merchantId)
    const snapshot = yield* readSnapshot(routerStats, rows.map((row) => row.id))
    const baseAccounts = yield* Effect.forEach(rows, routingAccountOf)
    const accounts: ReadonlyArray<RoutingAccount> = baseAccounts.map((account) => ({
      ...account,
      breaker: snapshot.breakers[account.connectorAccountId] ?? closedBreaker
    }))
    const country = yield* Schema.decodeUnknownEffect(RoutingCountry)(created.payout.recipient.country).pipe(
      Effect.orDie
    )
    const routingPayment = {
      paymentId: created.payout.id,
      amount: created.payout.amount,
      method: {
        _tag: "mobile_money" as const,
        provider: created.payout.recipient.network,
        phoneNumber: created.payout.recipient.phoneNumber
      },
      country,
      captureMode: "automatic" as const
    }
    const decision = yield* planRoute({
      config,
      payment: routingPayment,
      accounts,
      stats: snapshot.stats,
      at,
      mode: "payout"
    })

    const breakers = new Map<string, BreakerState>()
    const stats = new Map<string, RoutingStat>(snapshot.stats.map((stat) => [routingKeyId(stat.key), stat]))
    const attempted: Array<ConnectorAccountId> = []
    const startedAt = yield* Clock.currentTimeMillis
    let current = created
    let stopped = false
    let terminalError: DomainError | undefined
    let lastRejection: PayoutFailureCode = "unknown"
    let earlier: { readonly why: EarlierTry; readonly tried: number } | undefined

    for (const candidate of decision.candidates) {
      if (attempted.length >= config.maxAttempts) {
        break
      }
      const nowMillis = yield* Clock.currentTimeMillis
      if (nowMillis - startedAt >= config.timeBudgetMs) {
        break
      }
      const row = rows.find((entry) => entry.id === candidate.connectorAccountId)
      if (row === undefined) {
        continue
      }
      const breakerBefore = breakers.get(row.id) ?? snapshot.breakers[row.id] ?? closedBreaker
      breakers.set(row.id, admitBreakerProbe(breakerBefore, at, config.breaker))
      attempted.push(row.id)
      const schedule = feeScheduleOf(row)
      const connector: ConnectorShape = yield* deps.connectorFor(row)
      const send = connector.payout
      if (send === undefined) {
        continue
      }
      const attemptId = yield* deps.ids.attemptId()
      const request: Mutable<PayoutRequest> = {
        payoutId: created.payout.id,
        connectorAccountId: row.id,
        amount: created.payout.amount,
        recipient: created.payout.recipient,
        idempotencyKey: `${command.idempotencyKey}:${attemptId}`,
        country: yield* Schema.decodeUnknownEffect(ConnectorCountryCode)(
          created.payout.recipient.country
        ).pipe(Effect.orDie)
      }
      if (created.payout.reason !== undefined) {
        request.reason = created.payout.reason
      }
      const key = routingKeyOf(routingPayment, row.id, "payout")
      const outcome = yield* Effect.result(send(request))
      const attemptBase = {
        id: attemptId,
        payoutId: created.payout.id,
        connectorAccountId: row.id,
        routingDecision:
          earlier === undefined
            ? decision
            : { ...decision, reason: retryReason(earlier.why, earlier.tried, "payout") },
        createdAt: at,
        updatedAt: at
      }

      if (outcome._tag === "Success") {
        const value: PayoutResult = outcome.success
        switch (value._tag) {
          case "rejected": {
            lastRejection = value.code
            earlier = { why: "refused", tried: (earlier?.tried ?? 0) + 1 }
            current = yield* recordAttempt(
              deps,
              current,
              { ...attemptBase, result: "rejected", reason: value.code },
              at
            )
            observe(stats, key, "failure")
            breakers.set(
              row.id,
              recordBreakerOutcome(
                breakers.get(row.id) ?? closedBreaker,
                { _tag: "failed", error: new ConnectorInvalidRequest({}) },
                at,
                config.breaker
              )
            )
            continue
          }
          case "failed": {
            current = yield* recordAttempt(
              deps,
              current,
              { ...attemptBase, result: "failed", reason: value.code, reference: value.rawCode },
              at
            )
            observe(stats, key, "failure")
            breakers.set(
              row.id,
              recordBreakerOutcome(
                breakers.get(row.id) ?? closedBreaker,
                { _tag: "failed", error: new ConnectorInvalidRequest({}) },
                at,
                config.breaker
              )
            )
            current = yield* settleFailed(deps, current, at, value.code, payoutFailureOf(value.code))
            stopped = true
            break
          }
          case "accepted":
          case "succeeded": {
            deps.store.putReference({
              attemptId,
              connectorAccountId: row.id,
              reference: value.reference
            })
            current = yield* recordAttempt(
              deps,
              current,
              {
                ...attemptBase,
                result: value._tag,
                reference: value.reference
              },
              at
            )
            observe(stats, key, "success")
            breakers.set(
              row.id,
              recordBreakerOutcome(
                breakers.get(row.id) ?? closedBreaker,
                { _tag: "succeeded" },
                at,
                config.breaker
              )
            )
            if (value._tag === "succeeded") {
              const fee = feeFor({ amount: created.payout.amount }, schedule, value.fee)
              current = yield* settleSucceeded(deps, current, at, fee)
            }
            stopped = true
            break
          }
          default: {
            const unreachable: never = value
            return unreachable
          }
        }
      } else {
        const error = outcome.failure
        if (failoverAllowed(error)) {
          lastRejection = rejectionOf(error)
          earlier = { why: earlierTryOf(error), tried: (earlier?.tried ?? 0) + 1 }
          current = yield* recordAttempt(
            deps,
            current,
            { ...attemptBase, result: "rejected", error },
            at
          )
          observe(stats, key, "failure")
          breakers.set(
            row.id,
            recordBreakerOutcome(
              breakers.get(row.id) ?? closedBreaker,
              { _tag: "failed", error },
              at,
              config.breaker
            )
          )
          continue
        }
        // The provider may hold the payout. Never send it again; leave it
        // processing for syncPayout to settle.
        current = yield* recordAttempt(
          deps,
          current,
          { ...attemptBase, result: "accepted", error },
          at
        )
        observe(stats, key, "failure")
        breakers.set(
          row.id,
          recordBreakerOutcome(
            breakers.get(row.id) ?? closedBreaker,
            { _tag: "failed", error },
            at,
            config.breaker
          )
        )
        stopped = true
        break
      }
      if (stopped) {
        break
      }
    }

    yield* commitStats(routerStats, stats, breakers)

    if (!stopped) {
      terminalError = payoutFailureOf(lastRejection)
      current = yield* settleFailed(deps, current, at, lastRejection, terminalError)
    }
    if (terminalError !== undefined) {
      return yield* terminalError
    }
    return respond(201, encodePayout(current.payout))
  }))

const sync = (
  deps: PayoutDeps,
  command: Extract<PayoutDoCommand, { readonly _tag: "sync" }>
): Effect.Effect<DoResult, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const payoutId = yield* decode(PayoutIdSchema, command.payoutId)
    const at = yield* decode(Schema.DateTimeUtcFromString, command.now)
    const record = stateOf(deps)
    if (Option.isNone(record)) {
      return yield* new PayoutNotFound({ payoutId })
    }
    const payout = record.value.payout
    if (payout.state !== "processing") {
      return respond(200, encodePayout(payout))
    }
    const last = payout.attempts.slice().reverse().find((attempt) => attempt.result === "accepted")
    if (last === undefined) {
      return respond(200, encodePayout(payout))
    }
    const row = yield* accountById(deps.db, payout.merchantId, last.connectorAccountId)
    if (row === undefined) {
      return respond(200, encodePayout(payout))
    }
    const connector = yield* deps.connectorFor(row)
    const syncPayout = connector.syncPayout
    if (syncPayout === undefined) {
      return respond(200, encodePayout(payout))
    }
    const reference = deps.store.references().find((entry) => entry.attemptId === last.id)
    const request: Mutable<PayoutSyncRequest> = {
      payoutId: payout.id,
      connectorAccountId: last.connectorAccountId,
      amount: payout.amount,
      recipient: payout.recipient,
      idempotencyKey: `${payout.id}:${last.id}`
    }
    if (reference !== undefined) {
      request.reference = connectorReference(reference.reference)
    }
    if (payout.reason !== undefined) {
      request.reason = payout.reason
    }
    const outcome = yield* Effect.result(syncPayout(request))
    if (outcome._tag === "Failure") {
      yield* Effect.logWarning(`payout ${payoutId} sync failed: ${outcome.failure._tag}`)
      return respond(200, encodePayout(payout))
    }
    switch (outcome.success._tag) {
      case "accepted":
        return respond(200, encodePayout(payout))
      case "succeeded": {
        const fee = feeFor({ amount: payout.amount }, feeScheduleOf(row), outcome.success.fee)
        const next = yield* settleSucceeded(deps, record.value, at, fee)
        return respond(200, encodePayout(next.payout))
      }
      case "failed": {
        const next = yield* settleFailed(
          deps,
          record.value,
          at,
          outcome.success.code,
          payoutFailureOf(outcome.success.code)
        )
        return respond(200, encodePayout(next.payout))
      }
      default: {
        const unreachable: never = outcome.success
        return unreachable
      }
    }
  }).pipe(
    Effect.catch((error) => Effect.succeed(fail(error)))
  )

export const executePayout = (
  deps: PayoutDeps,
  command: PayoutDoCommand
): Effect.Effect<DoResult, never, HttpClient.HttpClient> => {
  switch (command._tag) {
    case "create":
      return create(deps, command)
    case "get":
      return Effect.gen(function* () {
        const payoutId = yield* decode(PayoutIdSchema, command.payoutId)
        const record = stateOf(deps)
        if (Option.isNone(record)) {
          return yield* new PayoutNotFound({ payoutId })
        }
        return respond(200, encodePayout(record.value.payout))
      }).pipe(
        Effect.catchTag("ValidationFailed", (error) => Effect.succeed(fail(error))),
        Effect.catchTag("PayoutNotFound", (error) => Effect.succeed(fail(error)))
      )
    case "sync":
      return sync(deps, command)
    default: {
      const unreachable: never = command
      return Effect.sync(() => fail(new ValidationFailed({ issues: [{ path: [], message: String(unreachable) }] })))
    }
  }
}
