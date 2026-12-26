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
import { knowsNetwork, recordFor, sampleBeta } from "./bandit.ts"
import type { BetaStats, RoutingStat } from "./bandit.ts"
import { breakerAllowsAttempt } from "./breaker.ts"
import { banditSettings } from "./config.ts"
import type { RoutingConfig } from "./config.ts"
import { describeKind, describeSource, recentShare, recordReason } from "./reasons.ts"
import { methodKindOf, routingKeyId, routingKeyOf } from "./model.ts"
import type { CountryCode, RoutingAccount, RoutingMethod, RoutingMode, RoutingPayment } from "./model.ts"

export interface RoutingInput {
  readonly config: RoutingConfig
  readonly payment: RoutingPayment
  /** What an account must cover, when it is not where the payment comes from. */
  readonly eligibilityCountry?: CountryCode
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
  readonly answerMs: number | undefined
  readonly knowsNetwork: boolean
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

const supports = (account: RoutingAccount, input: RoutingInput): boolean => {
  const { payment, eligibilityCountry, mode } = input
  return mode === "payout"
    ? supportsPayout(account, payment)
    : supportsPayment(account, {
      method: methodKindOf(payment.method),
      currency: payment.amount.currency,
      country: eligibilityCountry ?? payment.country,
      captureMode: payment.captureMode
    })
}

const eligibleAccounts = (
  input: RoutingInput
): ReadonlyArray<RoutingAccount> =>
  input.accounts.filter(
    (account) =>
      account.enabled &&
      supports(account, input) &&
      breakerAllowsAttempt(account.breaker, input.at, input.config.breaker)
  )

const slowAnswerMs = 10_000
const slowCost = 0.03

/** Speed decides only between providers that approve about as many. */
const patience = (answerMs: number | undefined): number =>
  answerMs === undefined ? 1 : 1 - slowCost * Math.min(answerMs / slowAnswerMs, 1)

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
    const accountStats = recordFor(stats, key, settings)
    const answerMs = stats.find((entry) => routingKeyId(entry.key) === routingKeyId(key))?.answerMs
    const score = (yield* sampleBeta(accountStats)) * patience(answerMs)
    const approvalEstimate = accountStats.alpha / (accountStats.alpha + accountStats.beta)
    const expectedFee = feeFor({ amount: payment.amount }, account.feeSchedule, undefined).amount
    scored.push({
      account,
      stats: accountStats,
      score,
      answerMs,
      knowsNetwork: knowsNetwork(stats, key),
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
  scored: ReadonlyArray<ScoredAccount>,
  explore: boolean
): Effect.fn.Return<ReadonlyArray<ScoredAccount>, never> {
  if (explore) {
    return yield* Random.shuffle(scored)
  }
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
    case "bandit":
      return byScore(scored)
  }
})

interface Ranking {
  readonly stage: RouteStage
  readonly ordered: ReadonlyArray<ScoredAccount>
  readonly payment: RoutingPayment
  readonly mode: RoutingMode
  /** This payment is one of the few that test every provider. */
  readonly explore: boolean
  /** How many providers that could take this are being left out because they are failing. */
  readonly failing: number
}

const balancedReason = (band: number, ordered: ReadonlyArray<ScoredAccount>, mode: RoutingMode): string => {
  const [first, ...others] = ordered.filter((entry) => entry.approvalEstimate >= band)
  if (first === undefined || others.length === 0) {
    return `It got the most ${mode === "payout" ? "payouts" : "payments"} like this one through lately.`
  }
  return others.every((other) => first.expectedFee.amount < other.expectedFee.amount)
    ? "Costs less, and approves about as many."
    : "Leaves you the most after fees, counting how often it approves."
}

const learningReason = (
  ordered: ReadonlyArray<ScoredAccount>,
  payment: RoutingPayment,
  mode: RoutingMode
): string => {
  const many = mode === "payout" ? "payouts" : "payments"
  const shares = ordered.map((entry) => recentShare(entry.stats))
  const [first] = shares
  if (shares.every((share) => share === undefined)) {
    return `None of your providers has a record of ${many} like this one yet, so Zepay is learning which does best.`
  }
  if (first === undefined) {
    return `It has no ${many} like this one yet, so it gets a small share to learn from.`
  }
  if (shares.every((share) => share === undefined || share <= first)) {
    return mode === "payout"
      ? "It got the most payouts like this one through lately."
      : `It approved the most ${describeSource(payment, ordered[0]?.knowsNetwork === true)} lately.`
  }
  const best = Math.max(...shares.map((share) => share ?? 0))
  const [leader, ...others] = ordered.map((entry) => entry.answerMs)
  const fastest =
    leader !== undefined && others.length > 0 && others.every((other) => other !== undefined && leader < other)
  if (fastest && best - first <= slowCost) {
    return "It answers faster, and approves about as many."
  }
  return "Zepay is checking whether it now does better than the one with the best record."
}

const decisionReason = (ranking: Ranking): string => {
  const { stage, ordered, payment, mode, explore, failing } = ranking
  if (explore) {
    return learningReason(ordered, payment, mode)
  }
  switch (stage._tag) {
    case "only_eligible":
      return failing > 0
        ? `The only provider for ${describeKind(payment, mode)} that is answering right now.`
        : `The only provider you have on for ${describeKind(payment, mode)}.`
    case "balanced":
      return balancedReason(stage.band, ordered, mode)
    case "bandit":
      return learningReason(ordered, payment, mode)
  }
}

const candidateReason = (stage: RouteStage, entry: ScoredAccount, mode: RoutingMode): string => {
  const record = recordReason(entry.stats, mode)
  return stage._tag === "balanced" && entry.approvalEstimate < stage.band
    ? `${record}, too far behind the best to pick for its price`
    : record
}

const buildDecision = (ranking: Ranking): RoutingDecision | undefined => {
  const candidates: Array<RoutingCandidate> = ranking.ordered.map((entry) => ({
    connectorAccountId: entry.account.connectorAccountId,
    score: entry.score,
    expectedFee: entry.expectedFee,
    reason: candidateReason(ranking.stage, entry, ranking.mode)
  }))
  const [first, ...rest] = candidates
  if (first === undefined) {
    return undefined
  }
  const nonEmpty: RoutingDecision["candidates"] = [first, ...rest]
  const reason = decisionReason(ranking)
  const strategy: RoutingStrategy = ranking.stage._tag
  return { strategy, reason, candidates: nonEmpty }
}

export const planRoute = Effect.fn("routing.planRoute")(function* (
  input: RoutingInput
): Effect.fn.Return<RoutingDecision, NoEligibleConnector> {
  const eligible = eligibleAccounts(input)
  if (eligible.length === 0) {
    return yield* new NoEligibleConnector()
  }
  const mode: RoutingMode = input.mode ?? "payment"
  const scored = yield* scoreAccounts(eligible, input.payment, input.stats, mode)
  const stage: RouteStage =
    eligible.length === 1
      ? { _tag: "only_eligible" }
      : input.config.optimize === "balanced"
        ? {
            _tag: "balanced",
            band: Math.max(...scored.map((entry) => entry.approvalEstimate)) - 0.05
          }
        : { _tag: "bandit" }
  const explore =
    stage._tag !== "only_eligible" && (yield* Random.next) < banditSettings.explorationFloor
  const ordered = yield* orderCandidates(stage, scored, explore)
  const able = input.accounts.filter((account) => account.enabled && supports(account, input))
  const decision = buildDecision({
    stage,
    ordered,
    payment: input.payment,
    mode,
    explore,
    failing: able.length - eligible.length
  })
  if (decision === undefined) {
    return yield* new NoEligibleConnector()
  }
  return decision
})
