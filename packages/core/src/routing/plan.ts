import { NoEligibleConnector } from "@zepay/domain"
import type {
  ConnectorAccountId,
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
import type { BanditSettings, RoutingConfig, RoutingRule, RuleClause } from "./config.ts"
import { describePayment, methodKindOf, routingKeyOf } from "./model.ts"
import type { RoutingAccount, RoutingMode, RoutingPayment } from "./model.ts"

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

interface RuleStage {
  readonly _tag: "rule"
  readonly rule: RoutingRule
  readonly accounts: ReadonlyArray<RoutingAccount>
}

interface SplitStage {
  readonly _tag: "volume_split"
  readonly selected: ConnectorAccountId
  readonly bucket: number
  readonly total: number
  readonly accounts: ReadonlyArray<RoutingAccount>
}

interface BanditStage {
  readonly _tag: "bandit"
}

interface BalancedStage {
  readonly _tag: "balanced"
  readonly band: number
}

type RouteStage = OnlyEligibleStage | RuleStage | SplitStage | BanditStage | BalancedStage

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

const supportsPayment = (account: RoutingAccount, payment: RoutingPayment): boolean => {
  const capabilities = account.capabilities
  return (
    capabilities.methods.includes(methodKindOf(payment.method)) &&
    capabilities.currencies.includes(payment.amount.currency) &&
    capabilities.countries.includes(payment.country) &&
    capabilities.captureModes.includes(payment.captureMode)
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
): boolean => (mode === "payout" ? supportsPayout(account, payment) : supportsPayment(account, payment))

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

const clauseMatches = (clause: RuleClause, payment: RoutingPayment): boolean => {
  if (clause.currency !== undefined && clause.currency !== payment.amount.currency) {
    return false
  }
  if (clause.method !== undefined && clause.method !== methodKindOf(payment.method)) {
    return false
  }
  if (clause.country !== undefined && clause.country !== payment.country) {
    return false
  }
  if (clause.captureMode !== undefined && clause.captureMode !== payment.captureMode) {
    return false
  }
  if (clause.amount !== undefined) {
    const amount = payment.amount.amount
    if (clause.amount.minMinor !== undefined && amount < clause.amount.minMinor) {
      return false
    }
    if (clause.amount.maxMinor !== undefined && amount > clause.amount.maxMinor) {
      return false
    }
  }
  return true
}

const orderedByPreference = (
  preference: ReadonlyArray<ConnectorAccountId>,
  eligible: ReadonlyArray<RoutingAccount>
): ReadonlyArray<RoutingAccount> => {
  const byId = new Map<ConnectorAccountId, RoutingAccount>()
  for (const account of eligible) {
    byId.set(account.connectorAccountId, account)
  }
  const preferred: Array<RoutingAccount> = []
  for (const id of preference) {
    const account = byId.get(id)
    if (account !== undefined && !preferred.includes(account)) {
      preferred.push(account)
    }
  }
  const rest = eligible
    .filter((account) => !preferred.includes(account))
    .toSorted((left, right) => compareAccountIds(left.connectorAccountId, right.connectorAccountId))
  return [...preferred, ...rest]
}

const ruleStage = (
  rules: ReadonlyArray<RoutingRule>,
  eligible: ReadonlyArray<RoutingAccount>,
  payment: RoutingPayment
): RuleStage | undefined => {
  for (const rule of rules) {
    if (!clauseMatches(rule.when, payment)) {
      continue
    }
    const preference = new Set<ConnectorAccountId>(rule.accounts)
    if (!eligible.some((account) => preference.has(account.connectorAccountId))) {
      continue
    }
    return { _tag: "rule", rule, accounts: orderedByPreference(rule.accounts, eligible) }
  }
  return undefined
}

// FNV low bits cluster on ids that differ in a few trailing characters, so the
// hash runs through the splitmix64 finalizer before the bucket is taken.
const hash64 = (input: string): bigint => {
  let hash = 0xcb_f2_9c_e4_84_22_23_25n
  for (const character of input) {
    hash ^= BigInt(character.codePointAt(0) ?? 0)
    hash = BigInt.asUintN(64, hash * 0x1_00_00_00_01_b3n)
  }
  const mixed = BigInt.asUintN(64, (hash ^ (hash >> 30n)) * 0xbf_58_47_6d_1c_e4_e5_b9n)
  const spread = BigInt.asUintN(64, (mixed ^ (mixed >> 27n)) * 0x94_d0_49_bb_13_31_11_ebn)
  return spread ^ (spread >> 31n)
}

interface WeightedAccount {
  readonly account: RoutingAccount
  readonly weight: number
}

const splitStage = (
  config: RoutingConfig,
  eligible: ReadonlyArray<RoutingAccount>,
  payment: RoutingPayment
): SplitStage | undefined => {
  if (config.split === undefined) {
    return undefined
  }
  const weighted: Array<WeightedAccount> = []
  for (const entry of config.split.weights) {
    const account = eligible.find(
      (candidate) => candidate.connectorAccountId === entry.connectorAccountId
    )
    if (account !== undefined) {
      weighted.push({ account, weight: entry.weight })
    }
  }
  const [head] = weighted
  if (head === undefined) {
    return undefined
  }
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0)
  const bucket = Number(hash64(payment.paymentId) % BigInt(total))
  let remaining = bucket
  let chosen: WeightedAccount = head
  for (const entry of weighted) {
    if (remaining < entry.weight) {
      chosen = entry
      break
    }
    remaining -= entry.weight
  }
  const rest = weighted
    .filter((entry) => entry !== chosen)
    .toSorted(
      (left, right) =>
        right.weight - left.weight ||
        compareAccountIds(left.account.connectorAccountId, right.account.connectorAccountId)
    )
    .map((entry) => entry.account)
  const unweighted = eligible
    .filter(
      (account) =>
        !weighted.some(
          (entry) => entry.account.connectorAccountId === account.connectorAccountId
        )
    )
    .toSorted((left, right) => compareAccountIds(left.connectorAccountId, right.connectorAccountId))
  return {
    _tag: "volume_split",
    selected: chosen.account.connectorAccountId,
    bucket,
    total,
    accounts: [chosen.account, ...rest, ...unweighted]
  }
}

const routeStage = (
  config: RoutingConfig,
  eligible: ReadonlyArray<RoutingAccount>,
  payment: RoutingPayment
): RouteStage => {
  if (eligible.length === 1) {
    return { _tag: "only_eligible" }
  }
  const rule = ruleStage(config.rules, eligible, payment)
  if (rule !== undefined) {
    return rule
  }
  const split = splitStage(config, eligible, payment)
  if (split !== undefined) {
    return split
  }
  return { _tag: "bandit" }
}

const scoreAccounts = Effect.fnUntraced(function* (
  eligible: ReadonlyArray<RoutingAccount>,
  payment: RoutingPayment,
  stats: ReadonlyArray<RoutingStat>,
  settings: BanditSettings,
  mode: RoutingMode
): Effect.fn.Return<ReadonlyArray<ScoredAccount>, never> {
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

const byPreference = (
  scored: ReadonlyArray<ScoredAccount>,
  accounts: ReadonlyArray<RoutingAccount>
): ReadonlyArray<ScoredAccount> => {
  const rank = new Map<ConnectorAccountId, number>()
  for (const [index, account] of accounts.entries()) {
    rank.set(account.connectorAccountId, index)
  }
  return scored.toSorted((left, right) => {
    const leftRank = rank.get(left.account.connectorAccountId) ?? Number.MAX_SAFE_INTEGER
    const rightRank = rank.get(right.account.connectorAccountId) ?? Number.MAX_SAFE_INTEGER
    return (
      leftRank - rightRank ||
      compareAccountIds(left.account.connectorAccountId, right.account.connectorAccountId)
    )
  })
}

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
  settings: BanditSettings
): Effect.fn.Return<ReadonlyArray<ScoredAccount>, never> {
  switch (stage._tag) {
    case "only_eligible":
      return scored
    case "rule":
    case "volume_split":
      return byPreference(scored, stage.accounts)
    case "balanced": {
      const inside = scored.filter((entry) => entry.approvalEstimate >= stage.band)
      const outside = byApproval(
        scored.filter((entry) => entry.approvalEstimate < stage.band)
      )
      return [...byExpectedNet(inside), ...outside]
    }
    case "bandit": {
      const explore = (yield* Random.next) < settings.explorationFloor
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
  eligibleCount: number,
  settings: BanditSettings
): string => {
  switch (stage._tag) {
    case "only_eligible":
      return `Only connector account eligible for ${describePayment(payment)}`
    case "rule":
      return `Rule "${stage.rule.id}" matched ${describePayment(payment)} and ranked ${eligibleCount} eligible accounts`
    case "volume_split":
      return `Volume split picked ${stage.selected} for ${payment.paymentId} (bucket ${stage.bucket} of ${stage.total})`
    case "balanced":
      return `Balanced cost routing ranked ${eligibleCount} eligible accounts by expected net within 5 points of the best approval estimate`
    case "bandit":
      return `Success-rate bandit ranked ${eligibleCount} eligible accounts with exploration floor ${settings.explorationFloor}`
  }
}

const candidateReason = (
  stage: RouteStage,
  entry: ScoredAccount,
  position: number,
  payment: RoutingPayment
): string => {
  switch (stage._tag) {
    case "only_eligible":
      return `Only eligible account for ${describePayment(payment)}`
    case "rule":
      return `Rule "${stage.rule.id}" preference, position ${position}`
    case "volume_split":
      return position === 1
        ? `Volume split selected bucket ${stage.bucket} of ${stage.total}`
        : `Volume split fallback, position ${position}`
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
  payment: RoutingPayment,
  settings: BanditSettings
): RoutingDecision | undefined => {
  const candidates: Array<RoutingCandidate> = ordered.map((entry, index) => ({
    connectorAccountId: entry.account.connectorAccountId,
    score: entry.score,
    expectedFee: entry.expectedFee,
    reason: candidateReason(stage, entry, index + 1, payment)
  }))
  const [first, ...rest] = candidates
  if (first === undefined) {
    return undefined
  }
  const nonEmpty: RoutingDecision["candidates"] = [first, ...rest]
  const reason = decisionReason(stage, payment, ordered.length, settings)
  if (stage._tag === "rule") {
    return { strategy: stage._tag, ruleId: stage.rule.id, reason, candidates: nonEmpty }
  }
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
  const planned = routeStage(input.config, eligible, input.payment)
  const scored = yield* scoreAccounts(
    eligible,
    input.payment,
    input.stats,
    input.config.bandit,
    input.mode ?? "payment"
  )
  const stage: RouteStage =
    planned._tag === "bandit" && input.config.optimize === "balanced"
      ? {
          _tag: "balanced",
          band: Math.max(...scored.map((entry) => entry.approvalEstimate)) - 0.05
        }
      : planned
  const ordered = yield* orderCandidates(stage, scored, input.config.bandit)
  const decision = buildDecision(stage, ordered, input.payment, input.config.bandit)
  if (decision === undefined) {
    return yield* new NoEligibleConnector()
  }
  return decision
})
