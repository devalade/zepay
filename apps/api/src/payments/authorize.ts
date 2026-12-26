import { Clock, Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  AllConnectorsFailed,
  MerchantNotFound,
  NoEligibleConnector,
  PaymentBlocked,
  ValidationFailed,
  isUsableNetworkToken
} from "@zepay/domain"
import type {
  AttemptFailure,
  ConnectorAccountId,
  ConnectorError,
  CurrencyCode,
  DomainError,
  EventId,
  MerchantId,
  PaymentAttempt,
  PaymentError,
  PaymentId,
  PaymentMethod,
  Recovery,
  RecoveryTry,
  RoutingDecision,
  Timestamp
} from "@zepay/domain"
import {
  CountryCode as RoutingCountryCode,
  RoutingCapabilities as RoutingCapabilitiesSchema,
  admitBreakerProbe,
  feeFor,
  closedBreaker,
  banditSettings,
  nextAttempt,
  nextRecovery,
  observeOutcome,
  knownCountry,
  paymentCountries,
  planRoute,
  earlierTryOf,
  retryReason,
  prefersDifferentAccount,
  recordBreakerOutcome,
  routingKeyId,
  routingKeyOf,
  statsFor,
  supportsPayment,
  transition,
  walletCountries
} from "@zepay/core"
import type {
  BreakerState,
  CountryCode,
  Payment,
  PaymentCommand,
  RecoveryDecision,
  RoutingAccount,
  RoutingKey,
  RoutingStat
} from "@zepay/core"
import { connectorReference, countryCode as connectorCountry } from "@zepay/connectors"
import { paymentMethodKinds } from "@zepay/api-spec"
import type { PaymentMethodKind } from "@zepay/api-spec"
import type { Mutable } from "../optional.ts"
import type { AuthorizeRequest, AuthorizeResult, ConnectorShape } from "@zepay/connectors"
import { enabledAccounts, feeScheduleOf } from "../db/connector-accounts.ts"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import { fraudHistoryOf, fraudRulesOf, recordFraudVelocity } from "../db/fraud.ts"
import { findMerchant } from "../db/merchants.ts"
import { routingConfigOf } from "../db/routing.ts"
import { cardTestingOf } from "../fraud/card-testing.ts"
import { fraudInputOf, shopperOf } from "../fraud/input.ts"
import type { Shopper } from "../fraud/input.ts"
import { blockedBy, scoreFraud } from "../fraud/score.ts"
import { commit } from "./persist.ts"
import type { PaymentDeps } from "./deps.ts"
import { networkTokenUseOf } from "./network-token.ts"
import { datapointOf } from "../analytics/datapoint.ts"
import { recordOutcome } from "../analytics/record.ts"
import { decodeSnapshot, encodeAccountIds, encodePatch } from "./protocol.ts"
import type { RouterStatsStub } from "./protocol.ts"

interface Envelope {
  readonly intentId: PaymentId
  readonly eventId: EventId
  readonly occurredAt: Timestamp
}

const callStats = <A>(label: string, run: () => Promise<A>): Effect.Effect<A> =>
  Effect.tryPromise({ try: run, catch: (cause) => new Error(`${label}: ${String(cause)}`) }).pipe(Effect.orDie)

const readSnapshot = (stats: RouterStatsStub, accountIds: ReadonlyArray<string>) =>
  Effect.flatMap(
    callStats("router_stats.snapshot", () => stats.snapshot(encodeAccountIds(accountIds))),
    (json) => Effect.sync(() => decodeSnapshot(json))
  )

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

const recordAttempt = (
  deps: PaymentDeps,
  current: Payment,
  attempt: PaymentAttempt,
  at: Timestamp
): Effect.Effect<Payment, PaymentError> =>
  Effect.gen(function* () {
    const [next, events] = yield* transition(Option.some(current), {
      _tag: "record_attempt",
      intentId: current.intent.id,
      eventId: yield* deps.ids.eventId(),
      occurredAt: at,
      attempt
    })
    yield* commit(deps, Option.some(current), next, events)
    return next
  })

const apply = (
  deps: PaymentDeps,
  current: Payment,
  at: Timestamp,
  build: (envelope: Envelope) => PaymentCommand
): Effect.Effect<Payment, PaymentError> =>
  Effect.gen(function* () {
    const [next, events] = yield* transition(Option.some(current), build({
      intentId: current.intent.id,
      eventId: yield* deps.ids.eventId(),
      occurredAt: at
    }))
    yield* commit(deps, Option.some(current), next, events)
    return next
  })

const resultOf = (value: AuthorizeResult): PaymentAttempt["result"] => {
  if (value._tag === "requires_action") {
    return "pending"
  }
  if (value.captured === true) {
    return "captured"
  }
  return value.pending === true ? "pending" : "authorized"
}

const resultForError = (error: ConnectorError): PaymentAttempt["result"] =>
  error._tag === "ConnectorDeclined" ? "declined" : "failed"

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

const defaultCountry = Schema.decodeUnknownSync(RoutingCountryCode)("NG")

const sellerCountryOf = (country: string | null): CountryCode => knownCountry(country) ?? defaultCountry

/** The methods routing would find an account for, so a page offers no other. */
export const payableMethods = (
  db: D1Database,
  merchant: { readonly id: MerchantId; readonly country: string | null },
  currency: CurrencyCode,
  keyMode: "test" | "live",
  visitorCountry: string | undefined
): Effect.Effect<ReadonlyArray<PaymentMethodKind>> =>
  Effect.gen(function* () {
    const rows = yield* enabledAccounts(db, merchant.id, keyMode)
    const accounts = yield* Effect.forEach(rows, routingAccountOf)
    const seller = sellerCountryOf(merchant.country)
    const wallets = walletCountries(currency, visitorCountry, seller)
    return paymentMethodKinds.filter((method) =>
      (method === "mobile_money" ? wallets : [seller]).some((country) =>
        accounts.some((account) =>
          supportsPayment(account, { method, currency, country, captureMode: "automatic" })
        )
      )
    )
  })

/** Ends a processing payment that no attempt can finish, then fails with why. */
const abandon = <E extends DomainError>(
  deps: PaymentDeps,
  current: Payment,
  at: Timestamp,
  error: E
): Effect.Effect<never, E | PaymentError> =>
  Effect.andThen(
    apply(deps, current, at, (envelope) => ({ _tag: "fail_payment", ...envelope, error })),
    Effect.fail(error)
  )

export interface AuthorizeOptions {
  /** A retry of a recovering payment, which succeeds with `payment_recovered`. */
  readonly recovery?: boolean
  /** Where a provider sends the shopper back after its own page. */
  readonly returnUrl?: string
  readonly shopper?: Shopper
}

/** The account that produced the decline a retry is moving away from. */
const avoidedAccount = (payment: Payment, options: AuthorizeOptions | undefined): ConnectorAccountId | undefined => {
  if (options?.recovery !== true) {
    return undefined
  }
  const last = payment.intent.recovery?.tries.at(-1)
  if (last?.declineCode === undefined || !prefersDifferentAccount(last.declineCode)) {
    return undefined
  }
  return last.connectorAccountId
}

const without = (
  decision: RoutingDecision,
  avoided: ConnectorAccountId | undefined
): RoutingDecision => {
  if (avoided === undefined) {
    return decision
  }
  const candidates = decision.candidates.filter(
    (candidate) => candidate.connectorAccountId !== avoided
  )
  const [first, ...rest] = candidates
  // A single eligible account still gets the retry: the plan prefers another
  // account, it does not require one.
  if (first === undefined) {
    return decision
  }
  const reason = first === decision.candidates[0] ? decision.reason : retryReason("failed", 1)
  return { ...decision, reason, candidates: [first, ...rest] }
}

/**
 * Records the decline and asks the plan for the next try. Stops at a hard
 * decline, at four tries and at the fourteenth day; anything else stays
 * recovering with the instant the workflow will wake for.
 */
const scheduleRecovery = (
  deps: PaymentDeps,
  payment: Payment,
  at: Timestamp,
  error: ConnectorError,
  connectorAccountId: ConnectorAccountId,
  country: string
): Effect.Effect<Option.Option<Payment>, PaymentError> =>
  Effect.gen(function* () {
    if (error._tag !== "ConnectorDeclined") {
      return Option.none()
    }
    const tryOfThisAttempt: RecoveryTry = {
      at,
      connectorAccountId,
      declineCode: error.declineCode
    }
    const previous = payment.intent.recovery
    const tries = [...(previous?.tries ?? []), tryOfThisAttempt]
    const startedAt = previous?.startedAt ?? at
    const decision: RecoveryDecision = nextRecovery({
      code: error.declineCode,
      tries: tries.map((entry) => entry.at),
      startedAt,
      declinedAt: at,
      country
    })
    if (decision._tag === "stop") {
      return Option.none()
    }
    const recovery: Recovery = {
      startedAt,
      nextTryAt: decision.at,
      tries
    }
    const next = yield* apply(deps, payment, at, (envelope) => ({
      _tag: "schedule_recovery",
      ...envelope,
      recovery
    }))
    return Option.some(next)
  })

const observe = (
  stats: Map<string, RoutingStat>,
  key: RoutingKey,
  outcome: "success" | "failure"
): void => {
  const before = statsFor([...stats.values()], key, banditSettings)
  stats.set(routingKeyId(key), observeOutcome({ key, stats: before }, outcome, banditSettings))
}

/**
 * Plans a route and walks its candidates until one answers, a non-retryable
 * error stops the cascade, or the attempt and time budgets run out. Every
 * attempt is recorded with the routing decision that produced it, every
 * admitted outcome feeds the bandit and the breaker, and the stats commit once
 * per flow even when it fails.
 */
export const authorize = (
  deps: PaymentDeps,
  payment: Payment,
  at: Timestamp,
  idempotencyKey: string,
  keyMode: "test" | "live",
  options?: AuthorizeOptions
): Effect.Effect<Payment, DomainError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const merchantId = payment.intent.merchantId
    const merchant = yield* findMerchant(deps.db, merchantId)
    if (merchant === undefined) {
      return yield* abandon(deps, payment, at, new MerchantNotFound())
    }
    const method: PaymentMethod | undefined = payment.intent.paymentMethod
    if (method === undefined) {
      return yield* abandon(
        deps,
        payment,
        at,
        new ValidationFailed({
          issues: [{ path: ["paymentMethod"], message: "a payment method is required to confirm" }]
        })
      )
    }
    const rows = yield* enabledAccounts(deps.db, merchantId, keyMode)
    if (rows.length === 0) {
      return yield* abandon(deps, payment, at, new NoEligibleConnector())
    }

    // The check runs once, before the first attempt. A payment that already
    // carries its result never runs it again, so a failover try and a second
    // authorize after a next action both reuse the first answer.
    let current = payment
    const shopper = shopperOf(payment.intent, options?.shopper)
    const unchecked =
      payment.intent.fraud === undefined &&
      payment.intent.attempts.length === 0 &&
      options?.recovery !== true
    if (unchecked) {
      const fraudInput = fraudInputOf(payment.intent, shopper)
      const rules = yield* fraudRulesOf(deps.db, merchantId)
      const history = yield* fraudHistoryOf(deps.db, merchantId, fraudInput, at)
      const scored = yield* scoreFraud(fraudInput, rules, history, deps.fraudProvider, at)
      const testing = yield* cardTestingOf(deps, payment.intent, shopper, keyMode, at)
      const check = testing === undefined ? scored : blockedBy(scored, testing)
      current = yield* apply(deps, current, at, (envelope) => ({
        _tag: "record_fraud_check",
        ...envelope,
        check
      }))
      yield* recordFraudVelocity(deps.db, merchantId, fraudInput, at)
      if (check.decision === "block") {
        const blocked = new PaymentBlocked({ score: check.score })
        yield* apply(deps, current, at, (envelope) => ({
          _tag: "fail_payment",
          ...envelope,
          error: blocked
        }))
        return yield* blocked
      }
    }
    // A review holds the capture until the merchant approves, even when the
    // payment asked for automatic capture.
    const captureMode =
      current.intent.fraud?.decision === "review" ? "manual" : current.intent.captureMode
    const config = yield* routingConfigOf(deps.db, merchantId)
    const routerStats = deps.routerStats(merchantId)
    const snapshot = yield* readSnapshot(routerStats, rows.map((row) => row.id))
    const baseAccounts = yield* Effect.forEach(rows, routingAccountOf)
    const accounts: ReadonlyArray<RoutingAccount> = baseAccounts.map((account) => ({
      ...account,
      breaker: snapshot.breakers[account.connectorAccountId] ?? closedBreaker
    }))

    const sellerCountry = sellerCountryOf(merchant.country)
    const countries = paymentCountries(method, shopper?.country, sellerCountry)
    const routingPayment = {
      paymentId: payment.intent.id,
      amount: payment.intent.amount,
      method,
      country: countries.origin,
      captureMode
    }
    const planned = yield* Effect.result(
      planRoute({
        config,
        payment: routingPayment,
        eligibilityCountry: countries.eligibility,
        accounts,
        stats: snapshot.stats,
        at
      })
    )
    if (planned._tag === "Failure") {
      return yield* abandon(deps, current, at, planned.failure)
    }
    const decision = without(planned.success, avoidedAccount(payment, options))

    const breakers = new Map<string, BreakerState>()
    const stats = new Map<string, RoutingStat>(snapshot.stats.map((stat) => [routingKeyId(stat.key), stat]))
    const failures: Array<AttemptFailure> = []
    const attempted: Array<ConnectorAccountId> = []
    const startedAt = yield* Clock.currentTimeMillis
    let settled = false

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
      const earlier = failures.at(-1)
      // Every attempt keeps why it got the payment: the ranking for the first,
      // the failure before it for the others.
      const routed =
        earlier === undefined
          ? decision
          : { ...decision, reason: retryReason(earlierTryOf(earlier.error), failures.length) }
      const schedule = feeScheduleOf(row)

      const built = yield* Effect.result(deps.connectorFor(row))
      if (built._tag === "Failure") {
        yield* commitStats(routerStats, stats, breakers)
        return yield* abandon(deps, current, at, built.failure)
      }
      const connector: ConnectorShape = built.success
      const tokenOption =
        method._tag === "card" && connector.capabilities.networkTokens
          ? yield* deps.networkTokenFor(merchantId, method.token)
          : Option.none()
      const activeToken = Option.filter(tokenOption, isUsableNetworkToken)
      const cryptogramOption =
        method._tag === "card" && Option.isSome(activeToken)
          ? yield* deps.networkTokenCryptogram(merchantId, method.token, current.intent.amount)
          : Option.none()
      const networkTokenUse = networkTokenUseOf(
        connector.capabilities.networkTokens,
        activeToken,
        cryptogramOption
      )
      const usedNetworkToken = Option.isSome(networkTokenUse)
      const attemptId = yield* deps.ids.attemptId()
      const attemptStarted = yield* Clock.currentTimeMillis
      // One datapoint per attempt outcome, written by the branch that knows the
      // final result. Latency is read at write time so a capture that follows
      // the authorize lands inside the attempt's own number.
      const recordAttemptOutcome = (
        result: PaymentAttempt["result"],
        error: ConnectorError | undefined
      ) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          recordOutcome(
            deps.metrics,
            datapointOf({
              merchantId: current.intent.merchantId,
              connectorAccountId: row.id,
              connector: row.connector,
              method: method._tag,
              country: countries.origin,
              amount: current.intent.amount,
              result,
              latencyMs: now - attemptStarted,
              error
            })
          )
        )
      const authorizeRequest: Mutable<AuthorizeRequest> = {
        paymentId: current.intent.id,
        connectorAccountId: row.id,
        amount: current.intent.amount,
        captureMode,
        paymentMethod: method,
        idempotencyKey: `${idempotencyKey}:${attemptId}`,
        metadata: current.intent.metadata,
        country: connectorCountry(countries.origin),
        sellerCountry: connectorCountry(sellerCountry)
      }
      if (current.intent.description !== undefined) {
        authorizeRequest.description = current.intent.description
      }
      if (options?.returnUrl !== undefined) {
        authorizeRequest.returnUrl = options.returnUrl
      }
      if (Option.isSome(networkTokenUse)) {
        authorizeRequest.networkToken = networkTokenUse.value
      }
      const outcome = yield* Effect.result(connector.authorize(authorizeRequest))
      const key = routingKeyOf(routingPayment, row.id)

      if (outcome._tag === "Success") {
        const value = outcome.success
        const automaticCapture =
          value._tag === "authorized" && value.captured !== true && value.pending !== true &&
          captureMode === "automatic"
        const capture =
          automaticCapture && value._tag === "authorized"
            ? yield* Effect.result(
                connector.capture({
                  paymentId: current.intent.id,
                  reference: connectorReference(value.reference),
                  amount: value.amount,
                  idempotencyKey: `${idempotencyKey}:${attemptId}:capture`
                })
              )
            : undefined

        if (capture !== undefined && capture._tag === "Failure") {
          current = yield* recordAttempt(
            deps,
            current,
            {
              id: attemptId,
              intentId: current.intent.id,
              connectorAccountId: row.id,
              result: resultForError(capture.failure),
              routingDecision: routed,
              error: capture.failure,
              fee: feeFor({ amount: current.intent.amount }, schedule, value.fee),
              ...(usedNetworkToken ? { networkToken: true } : undefined),
              createdAt: at,
              updatedAt: at
            },
            at
          )
          yield* recordAttemptOutcome(resultForError(capture.failure), capture.failure)
          observe(stats, key, "failure")
          breakers.set(
            row.id,
            recordBreakerOutcome(
              breakers.get(row.id) ?? closedBreaker,
              { _tag: "failed", error: capture.failure },
              at,
              config.breaker
            )
          )
          yield* commitStats(routerStats, stats, breakers)
          yield* apply(deps, current, at, (envelope) => ({
            _tag: "fail_payment",
            ...envelope,
            error: capture.failure
          }))
          return yield* capture.failure
        }

        // The recorded result is the PSP's final answer for this attempt: a
        // provider that captured in the same call is `captured`, not
        // `authorized`.
        const finalResult: PaymentAttempt["result"] =
          capture !== undefined ? "captured" : resultOf(value)

        const succeeded: Mutable<PaymentAttempt> = {
          id: attemptId,
          intentId: current.intent.id,
          connectorAccountId: row.id,
          result: finalResult,
          routingDecision: routed,
          fee: feeFor({ amount: current.intent.amount }, schedule, value.fee),
          createdAt: at,
          updatedAt: at
        }
        if (usedNetworkToken) {
          succeeded.networkToken = true
        }
        if (value._tag === "requires_action") {
          succeeded.nextAction = value.nextAction
        }
        current = yield* recordAttempt(deps, current, succeeded, at)
        yield* recordAttemptOutcome(finalResult, undefined)
        deps.store.putReference({
          attemptId,
          connectorAccountId: row.id,
          reference: connectorReference(value.reference)
        })
        observe(stats, key, "success")
        breakers.set(
          row.id,
          recordBreakerOutcome(breakers.get(row.id) ?? closedBreaker, { _tag: "succeeded" }, at, config.breaker)
        )
        settled = true

        if (value._tag === "requires_action") {
          current = yield* apply(deps, current, at, (envelope) => ({
            _tag: "require_action",
            ...envelope,
            nextAction: value.nextAction
          }))
          break
        }

        current = yield* apply(deps, current, at, (envelope) => ({
          _tag: "authorize_payment",
          ...envelope,
          amount: value.amount
        }))
        if (capture !== undefined) {
          current = yield* apply(deps, current, at, (envelope) =>
            options?.recovery === true
              ? { _tag: "recover_payment", ...envelope, amount: value.amount }
              : { _tag: "capture_payment", ...envelope, amount: value.amount }
          )
        }
        break
      }

      const error = outcome.failure
      current = yield* recordAttempt(
        deps,
        current,
        {
          id: attemptId,
          intentId: current.intent.id,
          connectorAccountId: row.id,
          result: resultForError(error),
          routingDecision: routed,
          error,
          fee: feeFor({ amount: current.intent.amount }, schedule, undefined),
          ...(usedNetworkToken ? { networkToken: true } : undefined),
          createdAt: at,
          updatedAt: at
        },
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
      yield* recordAttemptOutcome(resultForError(error), error)
      failures.push({ connectorAccountId: row.id, error })

      const elapsedMs = (yield* Clock.currentTimeMillis) - startedAt
      const [firstAttempted, ...restAttempted] = attempted
      if (firstAttempted === undefined) {
        break
      }
      const step = nextAttempt({
        decision,
        attempted: [firstAttempted, ...restAttempted],
        error,
        elapsedMs,
        config
      })
      if (step._tag === "stop" && step.reason === "not_retryable") {
        // An off-session decline that may pass later enters recovery instead of
        // ending the payment; the plan decides the next try or the stop.
        if (payment.intent.offSession === true && captureMode === "automatic") {
          const scheduled = yield* scheduleRecovery(deps, current, at, error, row.id, countries.origin)
          if (Option.isSome(scheduled)) {
            yield* commitStats(routerStats, stats, breakers)
            return scheduled.value
          }
        }
        yield* apply(deps, current, at, (envelope) => ({
          _tag: "fail_payment",
          ...envelope,
          error
        }))
        yield* commitStats(routerStats, stats, breakers)
        return yield* error
      }
      if (step._tag === "stop") {
        break
      }
    }

    yield* commitStats(routerStats, stats, breakers)

    if (settled) {
      return current
    }
    const [firstFailure, ...rest] = failures
    if (firstFailure === undefined) {
      return yield* abandon(deps, current, at, new NoEligibleConnector())
    }
    const allFailed = new AllConnectorsFailed({ attempts: [firstFailure, ...rest] })
    yield* apply(deps, current, at, (envelope) => ({
      _tag: "fail_payment",
      ...envelope,
      error: allFailed
    }))
    return yield* allFailed
  })
