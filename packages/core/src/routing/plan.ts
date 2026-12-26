import { NoEligibleConnector } from "@zepay/domain"
import type {
  CaptureMode,
  ConnectorAccountId,
  CurrencyCode,
  RoutingCandidate,
  RoutingDecision,
  RoutingStrategy,
  Timestamp
} from "@zepay/domain"
import { Effect, Random } from "effect"
import { feeFor } from "../fees.ts"
import { sampleBeta, statsFor } from "./bandit.ts"
import type { BetaStats, RoutingStat } from "./bandit.ts"
import { breakerAllowsAttempt } from "./breaker.ts"
import { banditSettings } from "./config.ts"
import type { RoutingConfig } from "./config.ts"
import { describePayment, methodKindOf, routingKeyOf } from "./model.ts"
import type { CountryCode, RoutingAccount, RoutingMethod, RoutingMode, RoutingPayment } from "./model.ts"

export interface RoutingInput {
  readonly config: RoutingConfig
  readonly payment: RoutingPayment
  readonly accounts: ReadonlyArray<RoutingAccount>
  readonly stats: ReadonlyArray<RoutingStat>
  readonly at: Timestamp
  readonly mode?: RoutingMode
}

interface OnlyEligibleStage {
  readonly _tag: "only_eligible"
}

interface BanditStage {
  readonly _tag: "bandit"
}

interface BalancedStage {
  readonly _tag: "balanced"
  readonly band: number
}

type RouteStage = OnlyEligibleStage | BanditStage | BalancedStage

interface ScoredAccount {
  readonly account: RoutingAccount
  readonly stats: BetaStats
  readonly score: number
  readonly approvalEstimate: number
  readonly expectedFee: ReturnType<typeof feeFor>["amount"]
  readonly expectedNet: number
}

const compareAccountIds = (left: ConnectorAccountId, right: ConnectorAccountId): number => {
  if (left === right) {
    return 0
  }
  return left < right ? -1 : 1
}

export interface PaymentNeed {
  readonly method: RoutingMethod
  readonly currency: CurrencyCode
  readonly country: CountryCode
  readonly captureMode: CaptureMode
}

export const supportsPayment = (account: RoutingAccount, need: PaymentNeed): boolean => {
  const capabilities = account.capabilities
  return (
    capabilities.methods.includes(need.method) &&
    capabilities.currencies.includes(need.currency) &&
    capabilities.countries.includes(need.country) &&
    capabilities.captureModes.includes(need.captureMode)
  )
}

const supportsPayout = (account: RoutingAccount, payment: RoutingPayment): boolean => {
  const payouts = account.capabilities.payouts
  return (
    payouts !== undefined &&
    payouts.currencies.includes(payment.amount.currency) &&
    payouts.countries.includes(payment.country)
  )
}

const supports = (
  account: RoutingAccount,
  payment: RoutingPayment,
  mode: RoutingMode
): boolean =>
  mode === "payout"
    ? supportsPayout(account, payment)
    : supportsPayment(account, {
      method: methodKindOf(payment.method),
      currency: payment.amount.currency,
      country: payment.country,
      captureMode: payment.captureMode
    })

const eligibleAccounts = (
  input: RoutingInput
): ReadonlyArray<RoutingAccount> => {
  const mode: RoutingMode = input.mode ?? "payment"
  return input.accounts.filter(
    (account) =>
      account.enabled &&
      supports(account, input.payment, mode) &&
      breakerAllowsAttempt(account.breaker, input.at, input.config.breaker)
  )
}

const scoreAccounts = Effect.fnUntraced(function* (
  eligible: ReadonlyArray<RoutingAccount>,
  payment: RoutingPayment,
  stats: ReadonlyArray<RoutingStat>,
  mode: RoutingMode
): Effect.fn.Return<ReadonlyArray<ScoredAccount>, never> {
  const settings = banditSettings
  const scored: Array<ScoredAccount> = []
  for (const account of eligible) {
    const key = routingKeyOf(payment, account.connectorAccountId, mode)
    const accountStats = statsFor(stats, key, settings)
    const score = yield* sampleBeta(accountStats)
    const approvalEstimate = accountStats.alpha / (accountStats.alpha + accountStats.beta)
    const expectedFee = feeFor({ amount: payment.amount }, account.feeSchedule, undefined).amount
    scored.push({
      account,
      stats: accountStats,
      score,
      approvalEstimate,
      expectedFee,
      expectedNet:
        approvalEstimate *
        (Number(payment.amount.amount) - Number(expectedFee.amount))
    })
  }
  return scored
})

const byScore = (scored: ReadonlyArray<ScoredAccount>): ReadonlyArray<ScoredAccount> =>
  scored.toSorted(
    (left, right) =>
      right.score - left.score ||
      compareAccountIds(left.account.connectorAccountId, right.account.connectorAccountId)
  )

const byApproval = (scored: ReadonlyArray<ScoredAccount>): ReadonlyArray<ScoredAccount> =>
  scored.toSorted(
    (left, right) =>
      right.approvalEstimate - left.approvalEstimate ||
      compareAccountIds(left.account.connectorAccountId, right.account.connectorAccountId)
  )

const byExpectedNet = (scored: ReadonlyArray<ScoredAccount>): ReadonlyArray<ScoredAccount> =>
  scored.toSorted(
    (left, right) =>
      right.expectedNet - left.expectedNet ||
      right.approvalEstimate - left.approvalEstimate ||
      compareAccountIds(left.account.connectorAccountId, right.account.connectorAccountId)
  )

const orderCandidates = Effect.fnUntraced(function* (
  stage: RouteStage,
  scored: ReadonlyArray<ScoredAccount>
): Effect.fn.Return<ReadonlyArray<ScoredAccount>, never> {
  switch (stage._tag) {
    case "only_eligible":
      return scored
    case "balanced": {
      const inside = scored.filter((entry) => entry.approvalEstimate >= stage.band)
      const outside = byApproval(
        scored.filter((entry) => entry.approvalEstimate < stage.band)
      )
      return [...byExpectedNet(inside), ...outside]
    }
    case "bandit": {
      const explore = (yield* Random.next) < banditSettings.explorationFloor
      if (explore) {
        return yield* Random.shuffle(scored)
      }
      return byScore(scored)
    }
  }
})

const decisionReason = (
  stage: RouteStage,
  payment: RoutingPayment,
  eligibleCount: number
): string => {
  switch (stage._tag) {
    case "only_eligible":
      return `Only connector account eligible for ${describePayment(payment)}`
    case "balanced":
      return `Balanced cost routing ranked ${eligibleCount} eligible accounts by expected net within 5 points of the best approval estimate`
    case "bandit":
      return `Success-rate learning ranked ${eligibleCount} eligible accounts with exploration floor ${banditSettings.explorationFloor}`
  }
}

const candidateReason = (
  stage: RouteStage,
  entry: ScoredAccount,
  payment: RoutingPayment
): string => {
  switch (stage._tag) {
    case "only_eligible":
      return `Only eligible account for ${describePayment(payment)}`
    case "balanced":
      return entry.approvalEstimate >= stage.band
        ? "lower cost at similar approval"
        : "outside the 5-point approval band, ranked by approval only"
    case "bandit":
      return `Thompson sample ${entry.score.toFixed(4)} from alpha ${entry.stats.alpha.toFixed(2)} and beta ${entry.stats.beta.toFixed(2)}`
  }
}

const buildDecision = (
  stage: RouteStage,
  ordered: ReadonlyArray<ScoredAccount>,
  payment: RoutingPayment
): RoutingDecision | undefined => {
  const candidates: Array<RoutingCandidate> = ordered.map((entry) => ({
    connectorAccountId: entry.account.connectorAccountId,
    score: entry.score,
    expectedFee: entry.expectedFee,
    reason: candidateReason(stage, entry, payment)
  }))
  const [first, ...rest] = candidates
  if (first === undefined) {
    return undefined
  }
  const nonEmpty: RoutingDecision["candidates"] = [first, ...rest]
  const reason = decisionReason(stage, payment, ordered.length)
  const strategy: RoutingStrategy = stage._tag
  return { strategy, reason, candidates: nonEmpty }
}

export const planRoute = Effect.fn("routing.planRoute")(function* (
  input: RoutingInput
): Effect.fn.Return<RoutingDecision, NoEligibleConnector> {
  const eligible = eligibleAccounts(input)
  if (eligible.length === 0) {
    return yield* new NoEligibleConnector()
  }
  const scored = yield* scoreAccounts(eligible, input.payment, input.stats, input.mode ?? "payment")
  const stage: RouteStage =
    eligible.length === 1
      ? { _tag: "only_eligible" }
      : input.config.optimize === "balanced"
        ? {
            _tag: "balanced",
            band: Math.max(...scored.map((entry) => entry.approvalEstimate)) - 0.05
          }
        : { _tag: "bandit" }
  const ordered = yield* orderCandidates(stage, scored)
  const decision = buildDecision(stage, ordered, input.payment)
  if (decision === undefined) {
    return yield* new NoEligibleConnector()
  }
  return decision
})
