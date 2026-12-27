import {
  ApiKeyId,
  AttemptId,
  ConnectorAccountId,
  ConnectorDeclined,
  ConnectorTimeout,
  ConnectorUnavailable,
  EventId,
  MerchantId,
  PaymentId,
  PayoutId,
  PriceId,
  ProductId,
  ReconciliationMismatchId,
  ReconciliationRunId,
  RefundId,
  SubscriptionId,
  Timestamp,
  TokenId,
  WebhookId,
  toPublicCode
} from "@zepay/domain"
import type {
  CaptureMode,
  ConnectorError,
  DeclineCode,
  FraudBlocklist,
  FraudCheck,
  FraudRules,
  Money,
  PaymentAttempt,
  PaymentEvent,
  PaymentIntent,
  PaymentMethod,
  PaymentState,
  Price,
  Product,
  Payout,
  ReconciliationMismatch,
  ReconciliationRun,
  Refund,
  RoutingCandidate,
  RoutingDecision,
  Subscription,
  SubscriptionPeriod,
  RenewalAttempt
} from "@zepay/domain"
import { isWebhookAddress, taxonomyResponse } from "@zepay/api-spec"
import type {
  AnalyticsOverview,
  AnalyticsOverviewQuery,
  ConnectorAccount,
  ConnectorAccountCreateRequest,
  ConnectorAccountPage,
  ConnectorAccountStatus,
  ConnectorAccountTestResult,
  ConnectorAccountUpdateRequest,
  ConnectorName,
  ErrorTaxonomyResponse,
  HealthResponse,
  MerchantProfile,
  PaymentCounts,
  PaymentCountsQuery,
  PaymentEventPage,
  PaymentListQuery,
  PaymentMethodFilter,
  PaymentPage,
  PaymentStatusGroup,
  PaymentView,
  PayoutCounts,
  PayoutCountsQuery,
  PayoutListQuery,
  PayoutPage,
  PriceCreateRequest,
  ProductCreateRequest,
  ProductView,
  SubscriptionView,
  ProductUpdateRequest,
  PriceUpdateRequest,
  ReconciliationMismatchCountQuery,
  ReconciliationMismatchCounts,
  ReconciliationMismatchPage,
  ReconciliationMismatchesQuery,
  ReconciliationResolveRequest,
  ReconciliationRunPage,
  ReconciliationRunsQuery,
  ReconciliationRunsStarted,
  ReconciliationRunRequest,
  RefundCounts,
  RefundCreateRequest,
  RoutingConfig,
  RoutingSimulation,
  RoutingSimulationRequest,
  SellerApiKey,
  SellerApiKeyCreated,
  SellerApiKeyPage,
  TokenCreateRequest,
  TokenCreateResponse,
  WebhookDelivery,
  WebhookDeliveryEventName,
  WebhookEndpoint,
  WebhookEndpointCreateRequest,
  WebhookEndpointStats,
  WebhookEndpointCreated,
  WebhookEndpointPage,
  CurrencyPricesReplaceRequest,
  PublicQuote,
  PublicQuoteQuery,
  SubscriberView,
  SubscriptionCounts,
  SubscriptionCountsQuery,
  SubscriptionDetail,
  SubscriptionListQuery,
  SubscriptionPage
} from "@zepay/api-spec"
import { ApiError, RequestFailed } from "@zepay/sdk/effect"
import { definitionOf } from "@zepay/connectors"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { formatAmount, formatMoney } from "@zepay/domain"
import { Zepay } from "./Zepay.ts"
import { accountsFor, routingAccountsOf } from "#domain/routing.ts"

// A deterministic stand-in for the API, for `?mock=1` and for the page tests.
// One seed serves both, so a screenshot and a test look at the same numbers.

type ConnectorAccountPageBody = typeof ConnectorAccountPage.Type
type WebhookEndpointPageBody = typeof WebhookEndpointPage.Type

interface EndpointListExtras {
  description?: string
  stats24h?: WebhookEndpointStats
}

interface EndpointUpdateExtras {
  secret?: string
  stats24h?: WebhookEndpointStats
  description?: string
}

interface DeliveryEventTypePart {
  eventType?: WebhookDeliveryEventName
}

const ulid = (n: number): string => "01J" + String(n).padStart(23, "0")

const paymentIdOf = (n: number): PaymentId => Schema.decodeSync(PaymentId)(`pay_${ulid(n)}`)
const attemptIdOf = (n: number): AttemptId => Schema.decodeSync(AttemptId)(`att_${ulid(n)}`)
const eventIdOf = (n: number): EventId => Schema.decodeSync(EventId)(`evt_${ulid(n)}`)
const refundIdOf = (n: number): RefundId => Schema.decodeSync(RefundId)(`ref_${ulid(n)}`)
const payoutIdOf = (n: number): PayoutId => Schema.decodeSync(PayoutId)(`po_${ulid(n)}`)
const accountIdOf = (n: number): ConnectorAccountId => Schema.decodeSync(ConnectorAccountId)(`ca_${ulid(n)}`)
const webhookIdOf = (n: number): WebhookId => Schema.decodeSync(WebhookId)(`whk_${ulid(n)}`)
const tokenIdOf = (n: number): TokenId => Schema.decodeSync(TokenId)(`tok_${ulid(n)}`)
const productIdOf = (n: number): ProductId => Schema.decodeSync(ProductId)(`prod_${ulid(n)}`)
const priceIdOf = (n: number): PriceId => Schema.decodeSync(PriceId)(`price_${ulid(n)}`)
const subscriptionIdOf = (n: number): SubscriptionId => Schema.decodeSync(SubscriptionId)(`sub_${ulid(n)}`)
const runIdOf = (n: number): ReconciliationRunId => Schema.decodeSync(ReconciliationRunId)(`rcn_${ulid(n)}`)
const mismatchIdOf = (n: number): ReconciliationMismatchId =>
  Schema.decodeSync(ReconciliationMismatchId)(`rcm_${ulid(n)}`)
const merchantId = Schema.decodeSync(MerchantId)(`mer_${ulid(1)}`)
const keyIdOf = (n: number): ApiKeyId => Schema.decodeSync(ApiKeyId)(`key_${ulid(n)}`)
const hourMs = 3_600_000
// The demo always looks like this month, so it ends at the current hour.
const demoNow = Math.floor(Date.now() / hourMs) * hourMs
// Payments thin out the further back they go, over about three weeks.
const ageOf = (hour: number): number => Math.min((hour * hour * 4) / 3, 540 + hour / 24)
const demoDay = (daysAgo: number): string => new Date(demoNow - daysAgo * 24 * hourMs).toISOString().slice(0, 10)

const momentAt = (hours: number): DateTime.Utc =>
  Schema.decodeSync(Timestamp)(new Date(demoNow - hours * 3_600_000).toISOString())

const money = (currency: Money["currency"], amount: bigint): Money => ({ amount, currency })

const providerLabel = (kind: ConnectorName): string => definitionOf(kind)?.label ?? kind

const accountPlan = [
  { connector: "simulator", label: "Simulator", status: "enabled" },
  {
    connector: "stripe",
    label: providerLabel("stripe"),
    status: "enabled",
    feeBasisPoints: 290,
    feeFixedMinor: 5000n,
    feeCurrency: "NGN"
  },
  {
    connector: "paystack",
    label: providerLabel("paystack"),
    status: "enabled",
    feeBasisPoints: 150,
    feeFixedMinor: 10_000n,
    feeCurrency: "NGN"
  },
  {
    connector: "flutterwave",
    label: providerLabel("flutterwave"),
    status: "disabled",
    feeBasisPoints: 140,
    feeFixedMinor: 0n,
    feeCurrency: "XOF"
  },
  { connector: "pawapay", label: providerLabel("pawapay"), status: "enabled" },
  {
    connector: "fedapay",
    label: providerLabel("fedapay"),
    status: "enabled",
    feeBasisPoints: 100,
    feeFixedMinor: 25n,
    feeCurrency: "XOF"
  },
  { connector: "feexpay", label: providerLabel("feexpay"), status: "enabled" },
  { connector: "payplus", label: providerLabel("payplus"), status: "disabled" },
  { connector: "kkiapay", label: providerLabel("kkiapay"), status: "disabled" }
] as const satisfies ReadonlyArray<{
  readonly connector: ConnectorName
  readonly label: string
  readonly status: ConnectorAccountStatus
  readonly feeBasisPoints?: number
  readonly feeFixedMinor?: bigint
  readonly feeCurrency?: Money["currency"]
}>

interface PaymentSpec {
  readonly state: PaymentState
  readonly currency: Money["currency"]
  readonly amount: bigint
  readonly account: 1 | 2 | 3 | 4
  readonly method: PaymentMethod
  readonly description: string
  readonly order?: string
  /** The price of a product, when the shopper paid on its page. */
  readonly priceId?: PriceId
  readonly subscription?: { readonly id: SubscriptionId; readonly renewal: boolean }
  readonly hoursAgo?: number
  readonly shopper?: { readonly email: string; readonly name?: string }
  readonly hour: number
  readonly decline: DeclineCode | undefined
  readonly providerFailure?: boolean
  readonly failover?: boolean
  /** The account that was down before `account` took the money. */
  readonly savedFrom?: 1 | 2 | 3 | 4
  readonly fraud?: FraudCheck
  readonly dispute?: "open" | "lost"
  readonly networkToken?: boolean
  readonly recovery?: {
    readonly startedAt: Timestamp
    readonly tries: ReadonlyArray<{
      readonly at: Timestamp
      readonly connectorAccountId: ConnectorAccountId
      readonly declineCode: DeclineCode
    }>
    readonly nextTryAt?: Timestamp
    readonly stopReason?: "recovered" | "failed" | "canceled"
  }
}

const card = (n: number): PaymentMethod => ({ _tag: "card", token: tokenIdOf(n) })

interface SubscriptionStory {
  readonly email: string
  readonly name: string
  readonly state: Subscription["state"]
  readonly method: PaymentMethod
  /** When each paid period began, in hours ago, the first one first. */
  readonly periods: readonly [number, ...ReadonlyArray<number>]
}

const month = 744

const stories: ReadonlyArray<SubscriptionStory> = [
  { email: "ada.umeh@example.com", name: "Ada Umeh", state: "active", method: card(21), periods: [2 * month + 24, month + 24, 24] },
  { email: "tunde.bakare@example.com", name: "Tunde Bakare", state: "past_due", method: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348034567890" }, periods: [2 * month + 30, month + 30] },
  { email: "mira.oyelaran@example.com", name: "Mira Oyelaran", state: "canceling", method: card(22), periods: [month + 610, 610] },
  { email: "chidinma.accounts@okonkwo-pharmacies-group.example.ng", name: "Chidinma Okonkwo", state: "ended", method: card(23), periods: [3 * month + 200] },
  { email: "yusuf.garba@example.com", name: "Yusuf Garba", state: "active", method: card(24), periods: [130] }
]

const subscriptionPrice: Money = { currency: "NGN", amount: 800_000n }

const subscriptionPayments: ReadonlyArray<PaymentSpec> = stories.flatMap((story, at) =>
  story.periods.map((hoursAgo, index) => ({
    state: "succeeded" as const,
    currency: subscriptionPrice.currency,
    amount: subscriptionPrice.amount,
    account: 2 as const,
    method: story.method,
    description: index === 0 ? "Ledger for small shops" : "Subscription renewal",
    order: "",
    priceId: priceIdOf(1),
    subscription: { id: subscriptionIdOf(at + 1), renewal: index > 0 },
    shopper: { email: story.email, name: story.name },
    hour: 0,
    hoursAgo,
    decline: undefined
  }))
)

// The payments of subscriptions come after the one-off ones, in the order of their stories.
const subscriptionPaymentIdOf = (story: number, period: number): PaymentId =>
  paymentIdOf(specs.length - subscriptionPayments.length + stories.slice(0, story).reduce((sum, entry) => sum + entry.periods.length, 0) + period + 1)

const specs: ReadonlyArray<PaymentSpec> = [
  {
    state: "succeeded",
    currency: "NGN",
    amount: 2_450_000n,
    account: 2,
    method: card(1),
    description: "Ankara print tote bag",
    order: "1042",
    priceId: priceIdOf(3),
    shopper: { email: "adaeze.okafor@example.com", name: "Adaeze Okafor" },
    hour: 1,
    decline: undefined,
    networkToken: true
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 890_000n,
    account: 1,
    method: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348012345678" },
    description: "Raw shea butter, 500 g",
    order: "1043",
    priceId: priceIdOf(4),
    shopper: { email: "tunde.balogun@example.com", name: "Tunde Balogun" },
    hour: 2,
    decline: undefined
  },
  {
    state: "failed",
    currency: "GHS",
    amount: 15_000n,
    account: 3,
    method: card(2),
    description: "Order 1044",
    hour: 3,
    decline: "insufficient_funds",
    failover: true
  },
  {
    state: "requires_capture",
    currency: "XOF",
    amount: 4_200_000n,
    account: 4,
    method: { _tag: "wallet_redirect", provider: "wave" },
    description: "Wedding catering for 120 guests, with two tasting sessions",
    order: "1045",
    priceId: priceIdOf(5),
    shopper: { email: "fatou.ndiaye@example.sn", name: "Fatou Ndiaye" },
    hour: 4,
    decline: undefined
  },
  {
    state: "requires_action",
    currency: "EUR",
    amount: 7990n,
    account: 2,
    method: card(3),
    description: "Order 1046",
    shopper: { email: "camille.laurent@example.fr", name: "Camille Laurent" },
    hour: 5,
    decline: undefined
  },
  {
    state: "canceled",
    currency: "KES",
    amount: 250_000n,
    account: 1,
    method: { _tag: "bank_transfer", bankCode: "01" },
    description: "Order 1047",
    hour: 6,
    decline: undefined
  },
  {
    state: "succeeded",
    currency: "ZAR",
    amount: 125_000n,
    account: 3,
    savedFrom: 2,
    method: card(4),
    description: "Order 1048",
    shopper: { email: "thandiwe.dlamini@example.co.za", name: "Thandiwe Dlamini" },
    hour: 7,
    decline: undefined
  },
  {
    state: "failed",
    currency: "USD",
    amount: 42_000n,
    account: 2,
    method: card(5),
    description: "Order 1049",
    hour: 8,
    decline: undefined,
    providerFailure: true,
    failover: true
  },
  {
    state: "processing",
    currency: "NGN",
    amount: 1_500_000n,
    account: 3,
    method: { _tag: "mobile_money", provider: "orange", phoneNumber: "+2348098765432" },
    description: "Order 1050",
    shopper: { email: "chidi.eze@example.com" },
    hour: 9,
    decline: undefined
  },
  {
    state: "partially_captured",
    currency: "NGN",
    amount: 6_000_000n,
    account: 2,
    method: card(6),
    description: "Order 1051",
    shopper: { email: "oluwadamilare.adebayo-ogunleye.procurement@adebayo-and-daughters-wholesale.example.ng", name: "Oluwadamilare Adebayo-Ogunleye" },
    hour: 10,
    decline: undefined
  },
  {
    state: "requires_payment_method",
    currency: "GBP",
    amount: 3200n,
    account: 1,
    method: { _tag: "bank_transfer" },
    description: "Order 1052",
    hour: 11,
    decline: undefined
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 340_000n,
    account: 3,
    method: card(7),
    description: "Hand-woven raffia basket",
    order: "1053",
    priceId: priceIdOf(6),
    hour: 12,
    decline: undefined,
    networkToken: true
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 2_450_000n,
    account: 2,
    method: card(8),
    description: "Ankara print tote bag",
    order: "0987",
    priceId: priceIdOf(3),
    shopper: { email: "ngozi.nwosu@example.com", name: "Ngozi Nwosu" },
    hour: 840,
    decline: undefined
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 3_400_000n,
    account: 3,
    method: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348023456789" },
    description: "Order 0988",
    hour: 960,
    decline: undefined
  },
  {
    state: "failed",
    currency: "USD",
    amount: 25_000n,
    account: 2,
    method: card(9),
    description: "Order 0989",
    hour: 1080,
    decline: "expired_card"
  },
  {
    state: "succeeded",
    currency: "XOF",
    amount: 2_000_000n,
    account: 4,
    method: { _tag: "wallet_redirect", provider: "wave" },
    description: "Order 0990",
    shopper: { email: "aissatou.bah@example.com", name: "Aïssatou Bah" },
    hour: 1200,
    decline: undefined
  },
  {
    state: "canceled",
    currency: "GHS",
    amount: 12_000n,
    account: 1,
    method: card(10),
    description: "Order 0991",
    hour: 1320,
    decline: undefined
  },
  {
    state: "recovering",
    currency: "NGN",
    amount: 2_200_000n,
    account: 3,
    method: card(11),
    description: "Order 0992",
    hour: 700,
    decline: "insufficient_funds",
    recovery: {
      startedAt: momentAt(700),
      tries: [
        {
          at: momentAt(700),
          connectorAccountId: accountIdOf(3),
          declineCode: "insufficient_funds"
        }
      ],
      nextTryAt: momentAt(-6)
    }
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 1_800_000n,
    account: 2,
    method: card(12),
    description: "Order 0993",
    shopper: { email: "kwame.mensah@example.com", name: "Kwame Mensah" },
    hour: 300,
    decline: undefined,
    recovery: {
      startedAt: momentAt(300),
      tries: [
        {
          at: momentAt(300),
          connectorAccountId: accountIdOf(2),
          declineCode: "insufficient_funds"
        }
      ],
      stopReason: "recovered"
    }
  },
  {
    state: "requires_capture",
    currency: "NGN",
    amount: 6_000_000n,
    account: 2,
    method: card(13),
    description: "Order 0994",
    hour: 900,
    decline: undefined,
    fraud: {
      score: 72,
      decision: "review",
      reasons: [
        `The amount ${formatMoney({ currency: "NGN", amount: 6_000_000n })} is above the ${formatMoney({ currency: "NGN", amount: 5_000_000n })} threshold.`,
        "The shopper country NG differs from the card country US."
      ],
      source: "provider",
      checkedAt: momentAt(900)
    }
  },
  {
    state: "succeeded",
    currency: "NGN",
    amount: 4_250_000n,
    account: 2,
    method: card(9),
    description: "Order 0987",
    hour: 860,
    decline: undefined,
    shopper: { email: "d.whitfield@example.com", name: "Dale Whitfield" },
    dispute: "open"
  },
  ...subscriptionPayments
]

const strategies = ["bandit", "balanced"] as const

const strategyOf = (index: number): RoutingDecision["strategy"] => strategies[index % strategies.length] ?? "bandit"

const candidatesOf = (
  winner: ConnectorAccountId,
  accounts: ReadonlyArray<ConnectorAccountId>
): readonly [RoutingCandidate, ...Array<RoutingCandidate>] => {
  const winnerCandidate: RoutingCandidate = {
    connectorAccountId: winner,
    score: 0.92,
    reason: "best recent success rate for this payment"
  }
  const rest = accounts.flatMap((account, index): ReadonlyArray<RoutingCandidate> => {
    if (account === winner) {
      return []
    }
    const candidate: RoutingCandidate = {
      connectorAccountId: account,
      score: index === 0 ? 0.81 : 0.7,
      reason: index === 0 ? "next account if this one fails" : "taken if the earlier accounts fail"
    }
    return [candidate]
  })
  return [winnerCandidate, ...rest]
}

const decisionOf = (winner: ConnectorAccountId, index: number): RoutingDecision => {
  const strategy = strategyOf(index)
  return {
    strategy,
    reason:
      strategy === "balanced"
        ? "lower cost at similar approval"
        : "best recent approvals for card · NGN · NG",
    candidates: candidatesOf(winner, [accountIdOf(1), accountIdOf(2), accountIdOf(3)])
  }
}

interface BuiltPayment {
  readonly intent: PaymentIntent
  readonly events: ReadonlyArray<PaymentEvent>
}

const feeForAccount = (
  account: 1 | 2 | 3 | 4,
  currency: Money["currency"],
  amount: bigint
): PaymentAttempt["fee"] | undefined => {
  const plan = accountPlan[account - 1]
  if (plan === undefined || !("feeBasisPoints" in plan)) {
    return undefined
  }
  const fixed = plan.feeCurrency === currency ? plan.feeFixedMinor : 0n
  return {
    amount: money(currency, (amount * BigInt(plan.feeBasisPoints)) / 10_000n + fixed),
    source: "estimated"
  }
}

const feeField = (
  account: 1 | 2 | 3 | 4,
  currency: Money["currency"],
  amount: bigint
): { readonly fee?: NonNullable<PaymentAttempt["fee"]> } => {
  const fee = feeForAccount(account, currency, amount)
  return fee === undefined ? {} : { fee }
}

type EventBody = PaymentEvent extends infer Event
  ? Event extends PaymentEvent
    ? Omit<Event, "eventId" | "intentId" | "sequence" | "occurredAt">
    : never
  : never

const buildPayment = (spec: PaymentSpec, index: number): BuiltPayment => {
  const id = paymentIdOf(index + 1)
  const account = accountIdOf(spec.account)
  const createdAt = momentAt(spec.hoursAgo ?? ageOf(spec.hour))
  const updatedAt = momentAt((spec.hoursAgo ?? ageOf(spec.hour)) - 0.02)
  const declineOf = (): ConnectorDeclined | undefined =>
    spec.decline === undefined
      ? undefined
      : new ConnectorDeclined({
          declineCode: spec.decline,
          rawCode: "51",
          rawMessage: "Declined by the issuer"
        })

  const attemptError: ConnectorError | undefined =
    spec.providerFailure === true ? new ConnectorUnavailable({ status: 503 }) : declineOf()

  const result: PaymentAttempt["result"] =
    spec.state === "failed" || spec.state === "recovering"
      ? spec.providerFailure === true
        ? "failed"
        : "declined"
      : spec.state === "succeeded"
        ? "captured"
        : spec.state === "processing"
          ? "pending"
          : "authorized"

  const attempts: ReadonlyArray<PaymentAttempt> =
    spec.state === "requires_payment_method"
      ? []
      : spec.failover === true && attemptError !== undefined
        ? [
            {
              id: attemptIdOf(index * 2 + 1),
              intentId: id,
              connectorAccountId: accountIdOf(1),
              result: "failed",
              routingDecision: decisionOf(accountIdOf(1), index),
              error: new ConnectorTimeout({}),
              ...feeField(1, spec.currency, spec.amount),
              createdAt,
              updatedAt
            },
            {
              id: attemptIdOf(index * 2 + 2),
              intentId: id,
              connectorAccountId: account,
              result: spec.providerFailure === true ? "failed" : "declined",
              routingDecision: {
                ...decisionOf(account, index + 1),
                reason: spec.providerFailure === true
                  ? "failover after the simulator timed out; this account did not answer either"
                  : "failover from Sandbox simulator after a retryable provider timeout"
              },
              error: attemptError,
              ...feeField(spec.account, spec.currency, spec.amount),
              createdAt: updatedAt,
              updatedAt
            }
          ]
        : [
            ...(spec.savedFrom === undefined
              ? []
              : [
                  {
                    id: attemptIdOf(index * 2 + 2),
                    intentId: id,
                    connectorAccountId: accountIdOf(spec.savedFrom),
                    result: "failed" as const,
                    routingDecision: decisionOf(accountIdOf(spec.savedFrom), index),
                    error: new ConnectorUnavailable({ status: 503 }),
                    createdAt,
                    updatedAt: createdAt
                  }
                ]),
            {
              id: attemptIdOf(index * 2 + 1),
              intentId: id,
              connectorAccountId: account,
              result,
              routingDecision: decisionOf(account, index),
              ...(attemptError === undefined ? undefined : { error: attemptError }),
              ...(spec.networkToken === true ? { networkToken: true } : undefined),
              ...feeField(spec.account, spec.currency, spec.amount),
              createdAt,
              updatedAt
            }
          ]

  const captureMode: CaptureMode = spec.state === "requires_capture" ? "manual" : "automatic"

  const intent: PaymentIntent = {
    id,
    merchantId,
    amount: money(spec.currency, spec.amount),
    captureMode,
    state: spec.state,
    paymentMethod: spec.method,
    attempts,
    description: spec.description,
    metadata: {
      order: spec.order ?? spec.description.replace("Order ", ""),
      ...(spec.priceId === undefined ? undefined : { price_id: spec.priceId }),
      ...(spec.subscription === undefined ? undefined : { subscription_id: spec.subscription.id }),
      ...(spec.subscription?.renewal === true ? { subscription_renewal: "true" } : undefined),
      ...spec.shopper
    },
    createdAt,
    updatedAt,
    ...(spec.recovery === undefined
      ? undefined
      : { recovery: spec.recovery, offSession: true }),
    ...(spec.fraud === undefined ? undefined : { fraud: spec.fraud }),
    ...(spec.dispute === undefined ? undefined : { dispute: spec.dispute })
  }

  const held = spec.state === "requires_capture" || spec.state === "partially_captured"
  const bodies: ReadonlyArray<EventBody> = [
    {
      _tag: "payment_created",
      merchantId,
      amount: intent.amount,
      captureMode,
      paymentMethod: spec.method,
      description: spec.description,
      metadata: intent.metadata
    },
    ...(spec.fraud === undefined ? [] : [{ _tag: "fraud_checked" as const, check: spec.fraud }]),
    ...attempts.map((attempt) => ({ _tag: "attempt_recorded" as const, attempt })),
    ...(spec.state === "requires_action" ? [{ _tag: "action_required" as const, nextAction: { _tag: "redirect_to_url" as const, url: "https://bank.example/confirm" } }] : []),
    ...(spec.state === "succeeded" || held ? [{ _tag: "payment_authorized" as const, amount: intent.amount }] : []),
    ...(spec.state === "partially_captured" ? [{ _tag: "payment_captured" as const, amount: money(spec.currency, spec.amount / 3n) }] : []),
    ...(spec.state === "succeeded"
      ? [{ _tag: spec.recovery === undefined ? ("payment_captured" as const) : ("payment_recovered" as const), amount: intent.amount }]
      : []),
    ...(spec.state === "canceled" ? [{ _tag: "payment_canceled" as const }] : []),
    ...(spec.state === "recovering" && spec.recovery !== undefined ? [{ _tag: "recovery_scheduled" as const, recovery: spec.recovery }] : []),
    ...(attemptError === undefined || spec.state === "recovering" ? [] : [{ _tag: "payment_failed" as const, error: attemptError }])
  ]
  const events = bodies.map(
    (body, at): PaymentEvent => ({
      ...body,
      eventId: eventIdOf(index * 10 + at + 1),
      intentId: id,
      sequence: at + 1,
      occurredAt: at === 0 ? createdAt : updatedAt
    })
  )

  return { intent, events }
}

const seedRouting = (): RoutingConfig => ({
  maxAttempts: 3,
  optimize: "approval"
})

const seedFraud = (): FraudRules => ({
  reviewAt: 60,
  blockAt: 85,
  amount: {
    enabled: true,
    thresholds: [{ currency: "NGN", amount: 5_000_000n }]
  },
  velocity: { enabled: true, hourlyLimit: 5, dailyLimit: 20 },
  country: { enabled: true },
  blocklist: {
    enabled: true,
    cardTokens: [],
    phones: [],
    emails: ["blocked@example.com"],
    ips: [],
    countries: []
  }
})

const seedAccounts = (): ReadonlyArray<ConnectorAccount> =>
  accountPlan.map((plan, index) => ({
    id: accountIdOf(index + 1),
    connector: plan.connector,
    label: plan.label,
    status: plan.status,
    ...("feeBasisPoints" in plan
      ? {
          feeSchedule: {
            basisPoints: plan.feeBasisPoints,
            fixed: [{ currency: plan.feeCurrency, amount: plan.feeFixedMinor }],
            cap: []
          }
        }
      : undefined),
    mode: "test",
    createdAt: momentAt(0),
    updatedAt: momentAt(0)
  }))

const seedRefunds = (payments: ReadonlyArray<PaymentIntent>): ReadonlyArray<Refund> => {
  const target = payments[0]
  if (target === undefined) {
    return []
  }
  return [
    {
      id: refundIdOf(1),
      intentId: target.id,
      amount: money(target.amount.currency, target.amount.amount / 4n),
      state: "succeeded",
      reason: "Shopper returned one item",
      createdAt: momentAt(0.9),
      updatedAt: momentAt(0.8)
    },
    {
      id: refundIdOf(2),
      intentId: target.id,
      amount: money(target.amount.currency, 100_000n),
      state: "pending",
      reason: "Partial goodwill refund",
      createdAt: momentAt(0.5),
      updatedAt: momentAt(0.5)
    }
  ]
}

const seedEndpoints = (): ReadonlyArray<WebhookEndpoint> => [
  {
    id: webhookIdOf(1),
    url: "https://api.ogunlesi.example/webhooks/zepay",
    description: "Shop server",
    events: ["payment.succeeded", "payment.failed", "payment.refunded"],
    status: "enabled",
    secret: "whsec_mock_a1",
    stats24h: { succeeded: 128, failed: 3 },
    createdAt: momentAt(0)
  },
  {
    id: webhookIdOf(2),
    url: "https://staging.ogunlesi.example/hooks",
    description: "Before we go live",
    events: ["payment.succeeded"],
    status: "disabled",
    secret: "whsec_mock_a2",
    stats24h: { succeeded: 9, failed: 0 },
    createdAt: momentAt(2)
  }
]

const deliveryId = "whd_01J00000000000000000000AA"

const seedDeliveries = (): ReadonlyArray<WebhookDelivery> => [
  {
    id: "whd_01J00000000000000000000AD",
    endpointId: webhookIdOf(1),
    eventId: eventIdOf(3),
    eventType: "payment.failed",
    status: "failed",
    attempts: 5,
    lastStatusCode: 500,
    lastError: "the endpoint answered 500: Internal Server Error",
    lastResponseExcerpt: "Internal Server Error",
    lastAttemptAt: momentAt(37),
    createdAt: momentAt(38),
    updatedAt: momentAt(37)
  },
  {
    id: "whd_01J00000000000000000000AC",
    endpointId: webhookIdOf(1),
    eventId: eventIdOf(2),
    eventType: "payment.refunded",
    status: "failing",
    attempts: 2,
    lastStatusCode: 503,
    lastError: "the endpoint answered 503: upstream unavailable",
    lastResponseExcerpt: "upstream unavailable",
    lastAttemptAt: momentAt(39),
    nextRetryAt: momentAt(-0.01),
    createdAt: momentAt(39.5),
    updatedAt: momentAt(39)
  },
  {
    id: "whd_01J00000000000000000000AB",
    endpointId: webhookIdOf(1),
    eventId: eventIdOf(1),
    eventType: "payment.succeeded",
    status: "succeeded",
    attempts: 1,
    lastStatusCode: 200,
    lastResponseExcerpt: "{\"ok\":true}",
    lastAttemptAt: momentAt(40),
    createdAt: momentAt(40),
    updatedAt: momentAt(40)
  },
  {
    id: deliveryId,
    endpointId: webhookIdOf(1),
    eventId: eventIdOf(1),
    eventType: "payment.succeeded",
    status: "succeeded",
    attempts: 1,
    lastStatusCode: 200,
    lastResponseExcerpt: "{\"received\":true}",
    lastAttemptAt: momentAt(41),
    createdAt: momentAt(41),
    updatedAt: momentAt(41)
  }
]

const runOf = (n: number, account: number, day: number, checked: number, mismatches: number, state: ReconciliationRun["state"] = "completed"): ReconciliationRun => ({
  id: runIdOf(n),
  connectorAccountId: accountIdOf(account),
  day: demoDay(day),
  state,
  checked,
  matched: checked - mismatches,
  mismatches,
  startedAt: momentAt(day * 24 - 12),
  ...(state === "completed" ? { finishedAt: momentAt(day * 24 - 12.2) } : undefined)
})

const seedReconciliationRuns = (): ReadonlyArray<ReconciliationRun> => [runOf(7, 2, 1, 31, 3), runOf(6, 3, 1, 12, 0), runOf(5, 5, 1, 9, 2), runOf(4, 6, 1, 0, 0, "failed"), runOf(3, 2, 2, 28, 1), runOf(2, 3, 2, 17, 0), runOf(1, 5, 2, 0, 0)]

const seedReconciliationMismatches = (): ReadonlyArray<ReconciliationMismatch> => {
  const base = (n: number, run: number, account: number, day: number) => ({
    id: mismatchIdOf(n),
    runId: runIdOf(run),
    connectorAccountId: accountIdOf(account),
    day: demoDay(day),
    createdAt: momentAt(day * 24 - 12.2)
  })
  const [tote] = specs
  const paid = { status: "succeeded", amountMinor: tote?.amount ?? 0n, currency: "NGN" } as const
  return [
    { ...base(6, 7, 2, 1), kind: "status_differs", subject: "payin", reference: "pi_3QYx7dLkdIwHu7ix0a9pTn2B", paymentId: paymentIdOf(1), zepay: paid, provider: { ...paid, status: "failed" }, state: "open" },
    { ...base(5, 7, 2, 1), kind: "amount_differs", subject: "payin", reference: "pi_3QYwK2LkdIwHu7ix1cVb8sQe", zepay: { status: "succeeded", amountMinor: 800_000n, currency: "NGN" }, provider: { status: "succeeded", amountMinor: 780_000n, currency: "NGN" }, state: "open" },
    { ...base(4, 7, 2, 1), kind: "fee_differs", subject: "payin", reference: "pi_3QYvR9LkdIwHu7ix0ZtMn4Wd", zepay: { status: "succeeded", amountMinor: 890_000n, currency: "NGN", feeMinor: 25_840n }, provider: { status: "succeeded", amountMinor: 890_000n, currency: "NGN", feeMinor: 34_710n }, state: "open" },
    { ...base(3, 5, 5, 1), kind: "missing_at_provider", subject: "payin", reference: "f4401bd2-299a-4650-8755-6f1a2b9c0d11", paymentId: paymentIdOf(4), zepay: { status: "succeeded", amountMinor: 4_200_000n, currency: "XOF" }, provider: {}, state: "open" },
    { ...base(2, 5, 5, 1), kind: "missing_in_zepay", subject: "payout", reference: "8a7f52c0-11de-4b53-9c3f-0de1b7a4e920", zepay: {}, provider: { status: "succeeded", amountMinor: 750_000n, currency: "XOF" }, state: "open" },
    {
      ...base(1, 3, 2, 2),
      kind: "status_differs",
      subject: "refund",
      reference: "re_3QYx7dLkdIwHu7ix0fPq1LmZ",
      refundId: refundIdOf(2),
      paymentId: paymentIdOf(1),
      zepay: { status: "pending", amountMinor: 100_000n, currency: "NGN" },
      provider: { status: "succeeded", amountMinor: 100_000n, currency: "NGN" },
      state: "resolved",
      note: "They settled the refund a day late. No money is missing.",
      resolvedBy: merchantId,
      resolvedAt: momentAt(30)
    }
  ]
}

// Assembled from its parts for the reason given in `key.ts`.
const keyStart = (kind: "sk" | "pk", mode: "test" | "live", shown: string): string => [kind, mode, shown].join("_")

const seedKeys = (): ReadonlyArray<SellerApiKey> => [
  {
    id: keyIdOf(1),
    kind: "secret",
    mode: "test",
    prefix: keyStart("sk", "test", "9f2a"),
    status: "active",
    createdAt: momentAt(720)
  },
  {
    id: keyIdOf(2),
    kind: "publishable",
    mode: "test",
    prefix: keyStart("pk", "test", "9f2a"),
    status: "active",
    createdAt: momentAt(720)
  },
  {
    id: keyIdOf(3),
    kind: "secret",
    mode: "live",
    prefix: keyStart("sk", "live", "4c71"),
    status: "active",
    createdAt: momentAt(168)
  },
  {
    id: keyIdOf(4),
    kind: "publishable",
    mode: "live",
    prefix: keyStart("pk", "live", "4c71"),
    status: "active",
    createdAt: momentAt(168)
  }
]

const apiError = (type: ApiError["type"], code: string, message: string): ApiError =>
  new ApiError({
    type,
    code,
    message,
    retryable: false,
    declineCode: Option.none(),
    attemptId: Option.none(),
    traceId: `trace_mock_${code}`,
    docUrl: `https://zepay.dev/docs/errors#${code}`
  })

const invalidAddress = (): ApiError =>
  apiError(
    "ValidationFailed",
    "validation_failed",
    "url must be a full http or https address, without a user name or password"
  )

const notFound = (id: string): ApiError =>
  apiError("PaymentNotFound", "payment_not_found", `No payment with id ${id}.`)

// Shown to a visitor, so each message names what they tried in plain words.
const unsupported = (message: string): RequestFailed =>
  new RequestFailed({ reason: "status", message })

interface PayoutStory {
  readonly to: Payout["recipient"]
  readonly amount: Money
  readonly reason?: string
  readonly hoursAgo: number
  /** The accounts asked, in order. Only the last one can have taken it. */
  readonly asked: readonly [AccountNumber, ...ReadonlyArray<AccountNumber>]
  readonly refusal?: string
  readonly state: Payout["state"]
}

type AccountNumber = 1 | 5 | 7

const payoutStories: ReadonlyArray<PayoutStory> = [
  { to: { name: "Kofi Mensah", phoneNumber: "+2250707123456", network: "moov", country: "CI" }, amount: money("XOF", 25_000n), reason: "Fabric delivery, second half", hoursAgo: 1, asked: [7], state: "processing" },
  { to: { name: "Awa Koné", phoneNumber: "+2290197123456", network: "mtn", country: "BJ" }, amount: money("XOF", 15_000n), reason: "Tailoring, week 51", hoursAgo: 3, asked: [5], state: "succeeded" },
  { to: { name: "Fatou Diop", phoneNumber: "+221771234567", network: "wave", country: "SN" }, amount: money("XOF", 8000n), reason: "Staff advance", hoursAgo: 7, asked: [5], refusal: "recipient_not_found", state: "failed" },
  { to: { phoneNumber: "+2290195443322", network: "moov", country: "BJ" }, amount: money("XOF", 142_500n), hoursAgo: 26, asked: [5, 7], refusal: "insufficient_provider_balance", state: "succeeded" },
  { to: { name: "Société Générale de Transport et de Logistique du Littoral", phoneNumber: "+2290166778899", network: "celtiis", country: "BJ" }, amount: money("XOF", 1_250_000n), reason: "Container clearance and three deliveries to Parakou", hoursAgo: 49, asked: [7], state: "succeeded" },
  { to: { name: "Ibrahim Sow", phoneNumber: "+221778901234", network: "orange", country: "SN" }, amount: money("XOF", 60_000n), reason: "Photography", hoursAgo: 75, asked: [7], state: "succeeded" },
  { to: { name: "Wanjiru Kamau", phoneNumber: "+254712345678", network: "mpesa", country: "KE" }, amount: money("KES", 1_850_000n), reason: "December rent", hoursAgo: 170, asked: [5], state: "succeeded" }
]

const candidateOf = (account: AccountNumber, rank: number) => ({
  connectorAccountId: accountIdOf(account),
  score: rank === 0 ? 0.94 : 0.88,
  reason: `${rank === 0 ? 94 : 88}% of recent payouts arrived`
})

const payoutOf = (story: PayoutStory, n: number): Payout => {
  const id = payoutIdOf(n)
  const createdAt = momentAt(story.hoursAgo)
  const updatedAt = momentAt(story.hoursAgo - 0.05)
  const [first, ...others] = story.asked
  return {
    id,
    merchantId,
    amount: story.amount,
    recipient: story.to,
    state: story.state,
    attempts: story.asked.map((account, at) => {
      const taken = at === others.length && story.state !== "failed"
      return {
        id: attemptIdOf(700 + n * 10 + at),
        payoutId: id,
        connectorAccountId: accountIdOf(account),
        result: taken ? (story.state === "succeeded" ? ("succeeded" as const) : ("accepted" as const)) : ("rejected" as const),
        routingDecision: {
          strategy: others.length > 0 ? ("bandit" as const) : ("only_eligible" as const),
          reason: at > 0 ? "The first provider refused it, so it moved to the next one." : "It approves most payouts to this network.",
          candidates: [candidateOf(first, 0), ...others.map((other, rank) => candidateOf(other, rank + 1))]
        },
        createdAt,
        updatedAt,
        ...(taken ? { reference: `po_${n}42` } : undefined),
        ...(taken || story.refusal === undefined ? undefined : { reason: story.refusal })
      }
    }),
    ...(story.reason === undefined ? undefined : { reason: story.reason }),
    ...(story.state === "failed" && story.refusal !== undefined ? { failureReason: story.refusal } : undefined),
    ...(story.state === "succeeded" ? { fee: { amount: money(story.amount.currency, story.amount.amount / 100n), source: "estimated" as const } } : undefined),
    createdAt,
    updatedAt
  }
}

const seedPayouts = (): Array<Payout> => payoutStories.map((story, at) => payoutOf(story, payoutStories.length - at))

interface Store {
  products: Array<Product>
  prices: Array<Price>
  images: Record<string, Array<string>>
  payments: Array<PaymentIntent>
  events: Array<PaymentEvent>
  merchantName: string
  named: boolean
  accounts: Array<ConnectorAccount>
  refunds: Array<Refund>
  payouts: Array<Payout>
  reconciliationRuns: Array<ReconciliationRun>
  reconciliationMismatches: Array<ReconciliationMismatch>
  endpoints: Array<WebhookEndpoint>
  deliveries: Array<WebhookDelivery>
  routing: RoutingConfig
  fraud: FraudRules
  subscriptions: Array<Subscription>
  subscriptionPeriods: Array<SubscriptionPeriod>
  keys: Array<SellerApiKey>
  nextKey: number
  simulations: number
}

const demoProfile = ({ merchantName, named }: Store): MerchantProfile => ({ id: merchantId, name: merchantName, named, country: "NG", mode: "test", live: false })

const seedStore = (): Store => {
  const built = specs.map(buildPayment)
  const payments = built.map((entry) => entry.intent)
  const refunds = seedRefunds(payments).slice()
  const refundEvents: ReadonlyArray<PaymentEvent> = refunds.map((refund, index) => ({
    _tag: "refund_recorded",
    eventId: eventIdOf(500 + index),
    intentId: refund.intentId,
    sequence: 5 + index,
    occurredAt: refund.createdAt,
    refund
  }))
  return {
    products: seedProducts(),
    prices: seedPrices(),
    images: {},
    payments,
    events: [...built.flatMap((entry) => entry.events), ...refundEvents],
    merchantName: "Ogunlesi & Sons Trading Company",
    named: true,
    accounts: seedAccounts().slice(),
    refunds,
    payouts: seedPayouts(),
    reconciliationRuns: seedReconciliationRuns().slice(),
    reconciliationMismatches: seedReconciliationMismatches().slice(),
    endpoints: seedEndpoints().slice(),
    deliveries: seedDeliveries().slice(),
    routing: seedRouting(),
    fraud: seedFraud(),
    subscriptions: seedSubscriptions(),
    subscriptionPeriods: seedSubscriptionPeriods(),
    keys: seedKeys().slice(),
    nextKey: 5,
    simulations: 0
  }
}

/** Someone who signed up a minute ago: two test keys, the simulator, and nothing else. */
const newStore = (): Store => ({
  ...seedStore(),
  products: [],
  prices: [],
  payments: [],
  events: [],
  merchantName: "awa.dossou",
  named: false,
  accounts: seedAccounts().slice(0, 1),
  refunds: [],
  payouts: [],
  reconciliationRuns: [],
  reconciliationMismatches: [],
  endpoints: [],
  deliveries: [],
  subscriptions: [],
  subscriptionPeriods: [],
  keys: seedKeys().slice(0, 2)
})

const seedSubscriptions = (): Array<Subscription> =>
  stories.map((story, at) => {
    const start = story.periods.at(-1) ?? 0
    const due = start - month
    return {
      id: subscriptionIdOf(at + 1),
      merchantId,
      productId: productIdOf(1),
      priceId: priceIdOf(1),
      subscriberEmail: story.email,
      state: story.state,
      amount: subscriptionPrice,
      interval: "month",
      anchorAt: momentAt(story.periods[0]),
      currentPeriodStart: momentAt(start),
      currentPeriodEnd: momentAt(due),
      periodIndex: story.periods.length,
      cancelAtPeriodEnd: story.state === "canceling",
      methodKind: story.method._tag,
      firstPaymentId: subscriptionPaymentIdOf(at, 0),
      ...(story.state === "past_due" ? { graceEndsAt: momentAt(due - 168) } : undefined),
      createdAt: momentAt(story.periods[0]),
      updatedAt: momentAt(start)
    }
  })

const seedSubscriptionPeriods = (): Array<SubscriptionPeriod> =>
  stories.flatMap((story, at) =>
    story.periods.map((start, period) => ({
      subscriptionId: subscriptionIdOf(at + 1),
      index: period + 1,
      startAt: momentAt(start),
      endAt: momentAt(start - month),
      state: "paid" as const,
      paymentId: subscriptionPaymentIdOf(at, period)
    }))
  )

const seedProducts = (): Array<Product> => [
  {
    id: productIdOf(1),
    merchantId,
    name: "Ledger for small shops",
    description: "A double-entry ledger that closes the month in minutes.",
    active: true,
    createdAt: momentAt(220),
    updatedAt: momentAt(30)
  },
  {
    id: productIdOf(2),
    merchantId,
    name: "Yearly bookkeeping review",
    description: "A one-hour review of last year's books.",
    active: false,
    createdAt: momentAt(400),
    updatedAt: momentAt(90)
  },
  ...[
    { n: 3, name: "Ankara print tote bag", description: "Lined, with an inside pocket. Made in Abeokuta." },
    { n: 4, name: "Raw shea butter, 500 g", description: "Unrefined, from a women's cooperative in Saki." },
    { n: 5, name: "Wedding catering for 120 guests, with two tasting sessions" },
    { n: 6, name: "Hand-woven raffia basket", description: "Each one is different. Ships in 3 days." }
  ].map(({ n, name, description }) => ({
    id: productIdOf(n),
    merchantId,
    name,
    ...(description === undefined ? undefined : { description }),
    active: true,
    createdAt: momentAt(900 - n * 100),
    updatedAt: momentAt(900 - n * 100)
  }))
]

const seedPrices = (): Array<Price> => [
  {
    id: priceIdOf(1),
    productId: productIdOf(1),
    type: "recurring",
    interval: "month",
    mainCurrency: "NGN",
    convertOtherCurrencies: true,
    active: true,
    currencyPrices: [
      { priceId: priceIdOf(1), amount: money("NGN", 800_000n) },
      { priceId: priceIdOf(1), amount: money("USD", 500n) }
    ],
    createdAt: momentAt(220),
    updatedAt: momentAt(30)
  },
  {
    id: priceIdOf(2),
    productId: productIdOf(1),
    type: "one_time",
    mainCurrency: "NGN",
    convertOtherCurrencies: false,
    active: true,
    currencyPrices: [{ priceId: priceIdOf(2), amount: money("NGN", 2_500_000n) }],
    createdAt: momentAt(200),
    updatedAt: momentAt(31)
  },
  ...[
    { n: 3, amounts: [money("NGN", 2_450_000n), money("XOF", 18_000n), money("GHS", 25_000n)] },
    { n: 4, amounts: [money("NGN", 890_000n)] },
    { n: 5, amounts: [money("XOF", 4_200_000n)] },
    { n: 6, amounts: [money("NGN", 340_000n)] }
  ].map(({ n, amounts }) => ({
    id: priceIdOf(n),
    productId: productIdOf(n),
    type: "one_time" as const,
    mainCurrency: amounts[0]?.currency ?? "NGN",
    convertOtherCurrencies: n !== 5,
    active: true,
    currencyPrices: amounts.map((amount) => ({ priceId: priceIdOf(n), amount })),
    createdAt: momentAt(900 - n * 100),
    updatedAt: momentAt(900 - n * 100)
  }))
]

const compareDescending = (left: string, right: string): number => (left < right ? 1 : left > right ? -1 : 0)

const endedInDecline = (payment: PaymentIntent): boolean =>
  payment.attempts.at(-1)?.error?._tag === "ConnectorDeclined"

export const groupOf = (payment: PaymentIntent): PaymentStatusGroup => {
  const { state } = payment
  switch (state) {
    case "succeeded":
    case "canceled":
    case "recovering":
      return state
    case "failed":
      return endedInDecline(payment) ? "declined" : "failed"
    case "requires_capture":
      return payment.fraud?.decision === "review" ? "in_review" : "needs_action"
    case "requires_payment_method":
    case "requires_confirmation":
    case "requires_action":
    case "processing":
    case "partially_captured":
      return "needs_action"
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

const rightNow = (): DateTime.Utc => DateTime.fromDateUnsafe(new Date())

/** Moves one demo payment on, and writes down what happened to it. */
const change = (
  store: Store,
  id: PaymentIntent["id"],
  next: (payment: PaymentIntent) => { readonly state: PaymentState; readonly event: EventBody }
) => {
  const payment = store.payments.find((candidate) => candidate.id === id)
  if (payment === undefined) {
    return Effect.fail(apiError("PaymentNotFound", "payment_not_found", `No payment with id ${id}.`))
  }
  const { state, event } = next(payment)
  const changed: PaymentIntent = { ...payment, state, updatedAt: rightNow() }
  store.payments = store.payments.map((candidate) => (candidate.id === id ? changed : candidate))
  store.events = [
    ...store.events,
    {
      ...event,
      eventId: eventIdOf(9000 + store.events.length),
      intentId: id,
      sequence: Math.max(...store.events.map((entry) => (entry.intentId === id ? entry.sequence : 0))) + 1,
      occurredAt: rightNow()
    }
  ]
  return Effect.succeed(changed)
}

const subscriptionViewOf = (store: Store, subscription: Subscription): SubscriptionView => {
  const product = store.products.find((entry) => entry.id === subscription.productId)
  const cover = store.images[subscription.productId]?.[0]
  return {
    ...subscription,
    product: { name: product?.name ?? "", ...(cover === undefined ? undefined : { imageUrl: cover }) }
  }
}

const foundSubscriptions = (store: Store, query: SubscriptionCountsQuery): ReadonlyArray<SubscriptionView> => {
  const words = query.q?.trim().toLowerCase() ?? ""
  return store.subscriptions
    .map((entry) => subscriptionViewOf(store, entry))
    .filter((entry) => query.productId === undefined || entry.productId === query.productId)
    .filter((entry) => `${entry.subscriberEmail} ${entry.product.name}`.toLowerCase().includes(words))
}

const productViewOf = (store: Store, product: Product): ProductView => {
  const prices = store.prices.filter((price) => price.productId === product.id)
  const ids = new Set<string>(prices.map((price) => price.id))
  const volume = new Map<Money["currency"], { readonly payments: number; readonly amount: bigint }>()
  for (const payment of store.payments) {
    const taken = ids.has(payment.metadata["price_id"] ?? "") ? takenOf(store, payment) : undefined
    if (taken !== undefined && taken.amount > 0n) {
      const sofar = volume.get(taken.currency)
      volume.set(taken.currency, { payments: (sofar?.payments ?? 0) + 1, amount: (sofar?.amount ?? 0n) + taken.amount })
    }
  }
  const rows = [...volume].toSorted((left, right) => right[1].payments - left[1].payments)
  const cover = store.images[product.id]?.[0]
  return {
    ...product,
    ...(cover === undefined ? undefined : { imageUrl: cover }),
    prices: prices.filter((price) => price.active).toSorted((left, right) => compareDescending(right.id, left.id)),
    sales: {
      payments: rows.reduce((sum, [, row]) => sum + row.payments, 0),
      volume: rows.map(([currency, row]) => money(currency, row.amount))
    }
  }
}

const viewOf = (payment: PaymentIntent, refunds: ReadonlyArray<Refund>): PaymentView => {
  const succeeded = refunds.filter((refund) => refund.intentId === payment.id && refund.state === "succeeded")
  return succeeded.length === 0
    ? payment
    : {
        ...payment,
        refunded: money(payment.amount.currency, succeeded.reduce((total, refund) => total + refund.amount.amount, 0n))
      }
}

const blocklistWith = (blocklist: FraudBlocklist, { metadata, paymentMethod: method }: PaymentIntent, blocked: boolean): FraudBlocklist => {
  const put = (list: ReadonlyArray<string>, value: string | undefined): ReadonlyArray<string> => {
    const others = list.filter((entry) => entry !== value)
    return blocked && value !== undefined ? [...others, value] : others
  }
  return {
    ...blocklist,
    enabled: blocked || blocklist.enabled,
    cardTokens: put(blocklist.cardTokens, method?._tag === "card" ? method.token : undefined),
    phones: put(blocklist.phones, method?._tag === "mobile_money" ? method.phoneNumber : undefined),
    emails: put(blocklist.emails, metadata["email"])
  }
}

const needsYou = ({ dispute, state }: PaymentView): boolean => state === "requires_capture" || state === "partially_captured" || dispute === "open"

const isWaiting = (state: PaymentState): boolean =>
  state === "requires_payment_method" ||
  state === "requires_confirmation" ||
  state === "requires_action" ||
  state === "processing" ||
  state === "recovering"

const inGroup = (payment: PaymentView, group: PaymentStatusGroup): boolean => {
  switch (group) {
    case "refunded":
      return payment.refunded !== undefined
    case "needs_you":
      return needsYou(payment)
    case "waiting":
      return isWaiting(payment.state)
    case "succeeded":
    case "declined":
    case "failed":
    case "recovering":
    case "in_review":
    case "needs_action":
    case "canceled":
      return groupOf(payment) === group
    default: {
      const unreachable: never = group
      return unreachable
    }
  }
}

const methodOf = (method: PaymentMethod): PaymentMethodFilter =>
  method._tag === "mobile_money" ? method.provider : method._tag

const paidBy = (payment: PaymentIntent, method: PaymentMethodFilter | undefined): boolean =>
  method === undefined ||
  (payment.paymentMethod !== undefined && methodOf(payment.paymentMethod) === method)

const isInCountsRange = (
  payment: PaymentIntent,
  query: PaymentCountsQuery
): boolean =>
  matchesPaymentQuery(payment, query.q) &&
  (query.currency === undefined || payment.amount.currency === query.currency) &&
  paidBy(payment, query.method) &&
  (query.connectorAccountId === undefined ||
    payment.attempts.at(-1)?.connectorAccountId === query.connectorAccountId) &&
  (query.createdAfter === undefined ||
    DateTime.toEpochMillis(payment.createdAt) >= DateTime.toEpochMillis(query.createdAfter)) &&
  (query.createdBefore === undefined ||
    DateTime.toEpochMillis(payment.createdAt) <= DateTime.toEpochMillis(query.createdBefore))

const countsOfPayments = (
  payments: ReadonlyArray<PaymentIntent>,
  query: PaymentCountsQuery,
  refunds: ReadonlyArray<Refund>
): PaymentCounts => {
  const inRange = payments.flatMap((payment) =>
    isInCountsRange(payment, query) ? [viewOf(payment, refunds)] : []
  )
  return {
    all: inRange.length,
    succeeded: inRange.filter((payment) => inGroup(payment, "succeeded")).length,
    declined: inRange.filter((payment) => inGroup(payment, "declined")).length,
    failed: inRange.filter((payment) => inGroup(payment, "failed")).length,
    recovering: inRange.filter((payment) => inGroup(payment, "recovering")).length,
    inReview: inRange.filter((payment) => inGroup(payment, "in_review")).length,
    needsAction: inRange.filter((payment) => inGroup(payment, "needs_action")).length,
    canceled: inRange.filter((payment) => inGroup(payment, "canceled")).length,
    refunded: inRange.filter((payment) => inGroup(payment, "refunded")).length,
    needsYou: inRange.filter((payment) => inGroup(payment, "needs_you")).length,
    waiting: inRange.filter((payment) => inGroup(payment, "waiting")).length
  }
}

const countsOfRefunds = (refunds: ReadonlyArray<Refund>): RefundCounts => ({
  all: refunds.length,
  succeeded: refunds.filter((refund) => refund.state === "succeeded").length,
  pending: refunds.filter((refund) => refund.state === "pending").length,
  failed: refunds.filter((refund) => refund.state === "failed").length
})

const payoutMatches = (payout: Payout, query: PayoutListQuery | PayoutCountsQuery): boolean => {
  const needle = (query.q ?? "").trim().toLowerCase()
  if (![payout.id, payout.recipient.phoneNumber, payout.recipient.name ?? ""].some((text) => text.toLowerCase().includes(needle))) {
    return false
  }
  const open = payout.state === "pending" || payout.state === "processing"
  if ("status" in query && query.status !== undefined && (query.status === "open" ? !open : open)) {
    return false
  }
  if ("state" in query && query.state !== undefined && payout.state !== query.state) {
    return false
  }
  if (query.currency !== undefined && payout.amount.currency !== query.currency) {
    return false
  }
  if (query.network !== undefined && payout.recipient.network !== query.network) {
    return false
  }
  if (
    query.createdAfter !== undefined &&
    DateTime.toEpochMillis(payout.createdAt) < DateTime.toEpochMillis(query.createdAfter)
  ) {
    return false
  }
  if (
    query.createdBefore !== undefined &&
    DateTime.toEpochMillis(payout.createdAt) > DateTime.toEpochMillis(query.createdBefore)
  ) {
    return false
  }
  return true
}

const pageOfPayouts = (payouts: ReadonlyArray<Payout>, query: PayoutListQuery): PayoutPage => {
  const filtered = payouts
    .filter((payout) => payoutMatches(payout, query))
    .filter((payout) => query.cursor === undefined || payout.id < query.cursor)
    .toSorted((left, right) => (left.id < right.id ? 1 : left.id > right.id ? -1 : 0))
  const limit = query.limit ?? 20
  const visible = filtered.slice(0, limit)
  const last = visible.at(-1)
  return filtered.length > limit && last !== undefined
    ? { data: visible, hasMore: true, nextCursor: last.id }
    : { data: visible, hasMore: false }
}

const countsOfPayouts = (payouts: ReadonlyArray<Payout>, query: PayoutCountsQuery): PayoutCounts => {
  const inRange = payouts.filter((payout) => payoutMatches(payout, query))
  return {
    all: inRange.length,
    pending: inRange.filter((payout) => payout.state === "pending").length,
    processing: inRange.filter((payout) => payout.state === "processing").length,
    succeeded: inRange.filter((payout) => payout.state === "succeeded").length,
    failed: inRange.filter((payout) => payout.state === "failed").length
  }
}

const countsOfMismatches = (
  mismatches: ReadonlyArray<ReconciliationMismatch>
): ReconciliationMismatchCounts => ({
  all: mismatches.length,
  open: mismatches.filter((mismatch) => mismatch.state === "open").length,
  resolved: mismatches.filter((mismatch) => mismatch.state === "resolved").length
})

const pageOfRuns = (runs: ReadonlyArray<ReconciliationRun>, query: ReconciliationRunsQuery): ReconciliationRunPage => {
  const rows = runs
    .filter((run) => query.date === undefined || run.day === query.date)
    .filter(
      (run) =>
        query.connectorAccountId === undefined || run.connectorAccountId === query.connectorAccountId
    )
    .filter((run) => query.state === undefined || run.state === query.state)
    .slice()
    .sort((left, right) => compareDescending(left.id, right.id))
  const limit = query.limit ?? 20
  const start = query.cursor === undefined ? 0 : rows.findIndex((run) => run.id === query.cursor) + 1
  const slice = rows.slice(start, start + limit)
  const last = slice.at(-1)
  const hasMore = start + slice.length < rows.length
  return {
    data: slice,
    hasMore,
    ...(hasMore && last !== undefined ? { nextCursor: last.id } : undefined)
  }
}

const pageOfMismatches = (
  mismatches: ReadonlyArray<ReconciliationMismatch>,
  query: ReconciliationMismatchesQuery
): ReconciliationMismatchPage => {
  const rows = mismatches
    .filter((mismatch) => query.run === undefined || mismatch.runId === query.run)
    .filter((mismatch) => query.kind === undefined || mismatch.kind === query.kind)
    .filter((mismatch) => query.state === undefined || mismatch.state === query.state)
    .slice()
    .sort((left, right) => compareDescending(left.id, right.id))
  const limit = query.limit ?? 20
  const start = query.cursor === undefined ? 0 : rows.findIndex((mismatch) => mismatch.id === query.cursor) + 1
  const slice = rows.slice(start, start + limit)
  const last = slice.at(-1)
  const hasMore = start + slice.length < rows.length
  return {
    data: slice,
    hasMore,
    ...(hasMore && last !== undefined ? { nextCursor: last.id } : undefined)
  }
}

const searchText = (payment: PaymentIntent): string =>
  [
    payment.id,
    payment.description ?? "",
    `${payment.amount.currency} ${formatAmount(payment.amount.amount, payment.amount.currency)}`,
    payment.amount.amount.toString(),
    JSON.stringify(payment.metadata)
  ]
    .join("\n")
    .toLowerCase()

const matchesPaymentQuery = (payment: PaymentIntent, q: string | undefined): boolean => {
  const needle = (q ?? "").trim().toLowerCase()
  if (needle === "") {
    return true
  }
  const digits = needle.replaceAll(/[.,\s]/gu, "")
  return searchText(payment).includes(needle) ||
    (digits !== needle && digits !== "" && searchText(payment).includes(digits))
}

const eventSearchText = (event: PaymentEvent): string => {
  const parts: Array<string> = [event.eventId, event.intentId, event._tag]
  if (event._tag === "refund_recorded") {
    parts.push(
      event.refund.id,
      event.refund.reason ?? "",
      event.refund.amount.currency,
      event.refund.amount.amount.toString()
    )
  }
  return parts.join("\n").toLowerCase()
}

const pageOfPayments = (
  payments: ReadonlyArray<PaymentIntent>,
  query: PaymentListQuery,
  refunds: ReadonlyArray<Refund>
): PaymentPage => {
  const sorted = payments.map((payment) => viewOf(payment, refunds)).sort((left, right) => {
    const byDate = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)
    return byDate === 0 ? compareDescending(left.id, right.id) : byDate
  })
  const filtered = sorted.filter(
    (payment) =>
      isInCountsRange(payment, query) &&
      (query.state === undefined || payment.state === query.state) &&
      (query.group === undefined || inGroup(payment, query.group))
  )
  const limit = query.limit ?? 8
  const cursorIndex =
    query.cursor === undefined ? -1 : filtered.findIndex((payment) => payment.id === query.cursor)
  const start = query.cursor === undefined ? 0 : cursorIndex + 1
  const slice = filtered.slice(start, start + limit)
  const last = slice.at(-1)
  const hasMore = start + slice.length < filtered.length
  return {
    data: slice,
    hasMore,
    ...(hasMore && last !== undefined ? { nextCursor: last.id } : undefined)
  }
}

const sumVolume = (payments: ReadonlyArray<PaymentIntent>): ReadonlyArray<Money> => {
  const totals = new Map<Money["currency"], bigint>()
  for (const payment of payments) {
    totals.set(payment.amount.currency, (totals.get(payment.amount.currency) ?? 0n) + payment.amount.amount)
  }
  return Array.from(totals, ([currency, amount]) => money(currency, amount)).sort((left, right) =>
    left.currency < right.currency ? -1 : 1
  )
}

interface VolumeTally<K> {
  readonly key: K
  readonly currency: Money["currency"]
  readonly payments: number
  readonly amount: bigint
}

const tallyInto = <K>(totals: Map<string, VolumeTally<K>>, key: K, { amount, currency }: Money): void => {
  const id = `${String(key)} ${currency}`
  const current = totals.get(id)
  totals.set(id, { key, currency, payments: (current?.payments ?? 0) + 1, amount: (current?.amount ?? 0n) + amount })
}

const takenOf = (store: Store, payment: PaymentIntent): Money =>
  money(
    payment.amount.currency,
    store.events.reduce(
      (sum, event) =>
        event.intentId === payment.id && (event._tag === "payment_captured" || event._tag === "payment_recovered")
          ? sum + event.amount.amount
          : sum,
      0n
    )
  )

const volumesOf = (store: Store, payments: ReadonlyArray<PaymentIntent>): Pick<AnalyticsOverview, "byDay" | "byMethod"> => {
  const days = new Map<string, VolumeTally<string>>()
  const methods = new Map<string, VolumeTally<PaymentMethodFilter>>()
  for (const payment of payments) {
    const taken = takenOf(store, payment)
    if (taken.amount === 0n) {
      continue
    }
    tallyInto(days, DateTime.formatIso(payment.createdAt).slice(0, 10), taken)
    if (payment.paymentMethod !== undefined) {
      tallyInto(methods, methodOf(payment.paymentMethod), taken)
    }
  }
  return {
    byDay: Array.from(days.values())
      .toSorted((left, right) => (`${left.key} ${left.currency}` < `${right.key} ${right.currency}` ? -1 : 1))
      .map((tally) => ({ day: tally.key, volume: money(tally.currency, tally.amount), payments: tally.payments })),
    byMethod: Array.from(methods.values())
      .toSorted((left, right) =>
        left.currency === right.currency
          ? right.payments - left.payments || (left.key < right.key ? -1 : 1)
          : left.currency < right.currency ? -1 : 1
      )
      .map((tally) => ({ method: tally.key, volume: money(tally.currency, tally.amount), payments: tally.payments }))
  }
}

const isAuthorized = (state: PaymentState): boolean =>
  state === "succeeded" || state === "requires_capture" || state === "partially_captured"

const thirtyDays = 30 * 24 * 3_600_000

const overviewOf = (store: Store, query: AnalyticsOverviewQuery = {}): AnalyticsOverview => {
  const to = query.to ?? DateTime.fromDateUnsafe(new Date(demoNow))
  const from = query.from ?? DateTime.fromDateUnsafe(new Date(demoNow - thirtyDays))
  const fromMs = DateTime.toEpochMillis(from)
  const toMs = DateTime.toEpochMillis(to)
  const payments = store.payments.filter((payment) => {
    const at = DateTime.toEpochMillis(payment.createdAt)
    return at >= fromMs && at <= toMs
  })
  const authorized = payments.filter((payment) => isAuthorized(payment.state))
  interface AccountCost {
    readonly fees: bigint
    readonly volume: bigint
    readonly approvals: number
    readonly estimated: number
    readonly reported: number
  }
  interface AccountTotals {
    readonly payments: number
    readonly authorized: number
    readonly withToken: { readonly payments: number; readonly authorized: number }
    readonly withoutToken: { readonly payments: number; readonly authorized: number }
    readonly costs: Map<Money["currency"], AccountCost>
  }
  const byAccount = new Map<ConnectorAccountId, AccountTotals>()
  for (const payment of payments) {
    const attempt = payment.attempts.at(-1)
    if (attempt === undefined) {
      continue
    }
    const account = attempt.connectorAccountId
    const current = byAccount.get(account) ?? {
      payments: 0,
      authorized: 0,
      withToken: { payments: 0, authorized: 0 },
      withoutToken: { payments: 0, authorized: 0 },
      costs: new Map<Money["currency"], AccountCost>()
    }
    const authorized = isAuthorized(payment.state)
    const currency = attempt.fee?.amount.currency ?? payment.amount.currency
    const cost = current.costs.get(currency) ?? {
      fees: 0n,
      volume: 0n,
      approvals: 0,
      estimated: 0,
      reported: 0
    }
    current.costs.set(currency, {
      fees: cost.fees + (attempt.fee?.amount.amount ?? 0n),
      volume: cost.volume + (authorized ? payment.amount.amount : 0n),
      approvals: cost.approvals + (authorized ? 1 : 0),
      estimated: cost.estimated + (attempt.fee?.source === "estimated" ? 1 : 0),
      reported: cost.reported + (attempt.fee?.source === "reported" ? 1 : 0)
    })
    byAccount.set(account, {
      payments: current.payments + 1,
      authorized: current.authorized + (authorized ? 1 : 0),
      withToken:
        attempt.networkToken === true
          ? {
              payments: current.withToken.payments + 1,
              authorized: current.withToken.authorized + (authorized ? 1 : 0)
            }
          : current.withToken,
      withoutToken:
        attempt.networkToken === true
          ? current.withoutToken
          : {
              payments: current.withoutToken.payments + 1,
              authorized: current.withoutToken.authorized + (authorized ? 1 : 0)
            },
      costs: current.costs
    })
  }
  const errorCounts = new Map<string, number>()
  for (const payment of payments) {
    for (const attempt of payment.attempts) {
      if (attempt.error !== undefined) {
        const code = toPublicCode(attempt.error)
        errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1)
      }
    }
  }
  return {
    window: { from, to },
    payments: payments.length,
    authorized: authorized.length,
    authorizationRate: payments.length === 0 ? 0 : authorized.length / payments.length,
    volume: sumVolume(authorized),
    ...volumesOf(store, payments),
    recovered: Array.from(
      payments
        .filter((payment) => payment.recovery?.stopReason === "recovered")
        .reduce((totals, payment) => {
          totals.set(
            payment.amount.currency,
            (totals.get(payment.amount.currency) ?? 0n) + payment.amount.amount
          )
          return totals
        }, new Map<Money["currency"], bigint>())
        .entries(),
      ([currency, amount]) => money(currency, amount)
    ).sort((left, right) => (left.currency < right.currency ? -1 : 1)),
    byConnector: Array.from(byAccount, ([connectorAccountId, value]) => {
      let currency: Money["currency"] | undefined
      let chosen: AccountCost | undefined
      for (const [candidate, cost] of value.costs) {
        if (
          chosen === undefined ||
          cost.volume > chosen.volume ||
          (cost.volume === chosen.volume && cost.fees > chosen.fees)
        ) {
          currency = candidate
          chosen = cost
        }
      }
      const fees = chosen?.fees ?? 0n
      const approvals = chosen?.approvals ?? 0
      const volume = chosen?.volume ?? 0n
      const estimated = chosen?.estimated ?? 0
      const reported = chosen?.reported ?? 0
      const paid = currency ?? "NGN"
      return {
        connectorAccountId,
        payments: value.payments,
        authorizationRate: value.payments === 0 ? 0 : value.authorized / value.payments,
        approvals,
        currency: paid,
        fees: money(paid, fees),
        costPerApproval: money(paid, approvals === 0 ? 0n : fees / BigInt(approvals)),
        effectiveRateBps: volume === 0n ? 0 : Number((fees * 10_000n) / volume),
        estimatedShare: estimated + reported === 0 ? 0 : estimated / (estimated + reported),
        ...(value.withToken.payments > 0 && value.withoutToken.payments > 0
          ? {
              networkTokens: {
                withToken: {
                  attempts: value.withToken.payments,
                  authorizationRate:
                    value.withToken.payments === 0
                      ? 0
                      : value.withToken.authorized / value.withToken.payments
                },
                withoutToken: {
                  attempts: value.withoutToken.payments,
                  authorizationRate:
                    value.withoutToken.payments === 0
                      ? 0
                      : value.withoutToken.authorized / value.withoutToken.payments
                }
              }
            }
          : undefined)
      }
    }),
    byErrorClass: Array.from(errorCounts, ([code, count]) => ({ code, count })).sort(
      (left, right) => right.count - left.count
    )
  }
}

const noise = (seed: number): number => {
  const value = Math.sin(seed * 12.9898) * 43_758.5453
  return value - Math.floor(value)
}

const simulateRun = (store: Store, request: RoutingSimulationRequest): RoutingSimulation => {
  store.simulations += 1
  const seed = store.simulations
  // The API assumes Nigeria when a request names no country, and so does the demo.
  const eligible = accountsFor(routingAccountsOf(store.accounts, overviewOf(store).byConnector), {
    currency: request.amount.currency,
    method: request.method,
    country: request.country ?? "NG"
  }).flatMap((account) => (account.enabled ? store.accounts.filter((candidate) => candidate.id === account.id) : []))
  const rates = new Map(overviewOf(store).byConnector.map((row) => [row.connectorAccountId, row.authorizationRate]))
  const rateOf = (id: ConnectorAccountId): number => rates.get(id) ?? 0.5
  const expectedFee = (id: ConnectorAccountId): bigint => {
    const account = store.accounts.find((candidate) => candidate.id === id)
    const schedule = account?.feeSchedule
    if (schedule === undefined) {
      return 0n
    }
    const fixed = schedule.fixed.find((entry) => entry.currency === request.amount.currency)?.amount ?? 0n
    return (request.amount.amount * BigInt(schedule.basisPoints)) / 10_000n + fixed
  }
  const cheapest = eligible.map((account) => account.id).toSorted((left, right) => {
    const difference = expectedFee(left) - expectedFee(right)
    return difference === 0n ? (left < right ? -1 : 1) : difference < 0n ? -1 : 1
  })[0]
  const weights: ReadonlyArray<{ readonly id: ConnectorAccountId; readonly weight: number }> =
    store.routing.optimize === "balanced" && cheapest !== undefined
      ? [{ id: cheapest, weight: 1 }]
      : eligible.map(({ id }) => ({ id, weight: rateOf(id) ** 4 }))

  if (weights.length === 0) {
    return { sampleSize: request.sampleSize, results: [] }
  }

  const jittered = weights.map((entry, index) => ({
    id: entry.id,
    weight: entry.weight * (0.85 + 0.3 * noise(seed * 31 + index))
  }))
  const total = jittered.reduce((sum, entry) => sum + entry.weight, 0)
  const results = jittered.map((entry) => ({
    connectorAccountId: entry.id,
    selections: Math.floor((entry.weight / total) * request.sampleSize),
    share: 0
  }))
  const remainder = request.sampleSize - results.reduce((sum, entry) => sum + entry.selections, 0)
  const ordered = results.slice().sort((left, right) => right.selections - left.selections)
  for (let index = 0; index < remainder; index += 1) {
    const target = ordered[index % ordered.length]
    if (target !== undefined) {
      target.selections += 1
    }
  }
  return {
    sampleSize: request.sampleSize,
    results: results.map((entry) => ({
      ...entry,
      share: request.sampleSize === 0 ? 0 : entry.selections / request.sampleSize
    }))
  }
}

export interface MockSeed {
  readonly payments: ReadonlyArray<PaymentIntent>
  readonly events: ReadonlyArray<PaymentEvent>
  readonly accounts: ReadonlyArray<ConnectorAccount>
  readonly refunds: ReadonlyArray<Refund>
  readonly payouts: ReadonlyArray<Payout>
  readonly endpoints: ReadonlyArray<WebhookEndpoint>
  readonly deliveries: ReadonlyArray<WebhookDelivery>
  readonly routing: RoutingConfig
  readonly fraud: FraudRules
  readonly overview: AnalyticsOverview
  readonly paymentPage: PaymentPage
  readonly eventPage: PaymentEventPage
  readonly accountPage: ConnectorAccountPageBody
  readonly endpointPage: WebhookEndpointPageBody
  readonly subscriptionCounts: SubscriptionCounts
  readonly reconciliationRuns: ReadonlyArray<ReconciliationRun>
  readonly reconciliationMismatches: ReadonlyArray<ReconciliationMismatch>
  readonly reconciliationMismatchCounts: ReconciliationMismatchCounts
  readonly keyPage: SellerApiKeyPage
  readonly taxonomy: ErrorTaxonomyResponse
}

export const mockSeed = (): MockSeed => {
  const store = seedStore()
  return {
    payments: store.payments,
    events: store.events,
    accounts: store.accounts,
    refunds: store.refunds,
    payouts: store.payouts,
    endpoints: store.endpoints,
    deliveries: store.deliveries,
    routing: store.routing,
    fraud: store.fraud,
    overview: overviewOf(store),
    paymentPage: pageOfPayments(store.payments, {}, store.refunds),
    eventPage: { data: store.events.slice().reverse(), hasMore: false },
    accountPage: { data: store.accounts, hasMore: false },
    endpointPage: { data: store.endpoints, hasMore: false },
    subscriptionCounts: {
      all: store.subscriptions.length,
      active: store.subscriptions.filter((entry) => entry.state === "active").length,
      pastDue: store.subscriptions.filter((entry) => entry.state === "past_due").length,
      canceling: store.subscriptions.filter((entry) => entry.state === "canceling").length,
      ended: store.subscriptions.filter((entry) => entry.state === "ended").length,
      mrr: {
        currency: "NGN",
        amount: store.subscriptions
          .filter((entry) => entry.state === "active" || entry.state === "canceling")
          .reduce((total, entry) => total + entry.amount.amount, 0n)
      }
    },
    reconciliationRuns: store.reconciliationRuns,
    reconciliationMismatches: store.reconciliationMismatches,
    reconciliationMismatchCounts: countsOfMismatches(store.reconciliationMismatches),
    keyPage: { data: store.keys, hasMore: false },
    taxonomy: taxonomyResponse
  }
}

export const mockAccountIds = {
  simulator: accountIdOf(1),
  stripe: accountIdOf(2),
  paystack: accountIdOf(3),
  flutterwave: accountIdOf(4),
  pawapay: accountIdOf(5),
  fedapay: accountIdOf(6),
  feexpay: accountIdOf(7),
  payplus: accountIdOf(8),
  kkiapay: accountIdOf(9)
}

export const mockIds = {
  payment: paymentIdOf(1),
  failedPayment: paymentIdOf(3),
  recoveringPayment: paymentIdOf(18),
  providerFailurePayment: paymentIdOf(8),
  refund: refundIdOf(1),
  payout: payoutIdOf(1),
  failedPayout: payoutIdOf(3),
  endpoint: webhookIdOf(1)
}

const buildClient = (store: Store): Layer.Layer<Zepay> =>
  Layer.sync(Zepay, () => {
    return Zepay.of({
      system: {
        health: () => Effect.succeed<HealthResponse>({ ok: true, version: "mock" })
      },
      auth: {
        requestEmailLink: () => Effect.fail(unsupported("The demo cannot email sign-in links. Sign out to sign in with your email.")),
        switchMode: () => Effect.fail(unsupported("The demo has no live money to look at. Sign in to use live.")),
        sendCode: () => Effect.fail(unsupported("The demo never asks for a code. Sign in to use live.")),
        confirm: () => Effect.fail(unsupported("The demo never asks for a code. Sign in to use live.")),
        signOut: () => Effect.fail(unsupported("The demo has no sign-in to end."))
      },
      merchant: {
        get: () => Effect.succeed(demoProfile(store)),
        update: (request) => {
          const name = request.name.trim()
          if (name === "" || name.length > 60) {
            return Effect.fail(apiError("ValidationFailed", "validation_failed", "Use a name of 1 to 60 characters."))
          }
          store.merchantName = name
          store.named = true
          return Effect.succeed(demoProfile(store))
        }
      },
      payments: {
        create: () => Effect.fail(unsupported("The demo cannot take payments. Sign in to take one.")),
        get: (id): Effect.Effect<PaymentView, ApiError> => {
          const payment = store.payments.find((candidate) => candidate.id === id)
          return payment === undefined ? Effect.fail(notFound(id)) : Effect.succeed(viewOf(payment, store.refunds))
        },
        list: (query) => Effect.succeed(pageOfPayments(store.payments, query ?? {}, store.refunds)),
        counts: (query) => Effect.succeed(countsOfPayments(store.payments, query ?? {}, store.refunds)),
        confirm: () => Effect.fail(unsupported("The demo cannot confirm payments. Sign in to confirm one.")),
        capture: (id, request) =>
          change(store, id, (payment) => {
            const left = money(payment.amount.currency, payment.amount.amount - takenOf(store, payment).amount)
            const amount = request?.amount ?? left
            return {
              state: amount.amount < left.amount ? "partially_captured" : "succeeded",
              event: { _tag: "payment_captured", amount }
            }
          }),
        cancel: (id) => change(store, id, () => ({ state: "canceled", event: { _tag: "payment_canceled" } })),
        markFraud: (id, { block = false, fraud }): Effect.Effect<PaymentView, ApiError> => {
          const payment = store.payments.find((candidate) => candidate.id === id)
          if (payment === undefined) {
            return Effect.fail(notFound(id))
          }
          const { markedFraud: _mark, ...plain }: PaymentView = payment
          const marked: PaymentView = fraud ? { ...plain, markedFraud: true } : plain
          store.payments = store.payments.map((candidate) => (candidate.id === id ? marked : candidate))
          if (block || !fraud) {
            store.fraud = { ...store.fraud, blocklist: blocklistWith(store.fraud.blocklist, payment, fraud) }
          }
          return Effect.succeed(viewOf(marked, store.refunds))
        }
      },
      refunds: {
        create: (request: RefundCreateRequest) => {
          const payment = store.payments.find((candidate) => candidate.id === request.paymentId)
          if (payment === undefined) {
            return Effect.fail(apiError("PaymentNotFound", "payment_not_found", `No payment with id ${request.paymentId}.`))
          }
          const refund: Refund = {
            id: refundIdOf(store.refunds.length + 1),
            intentId: payment.id,
            amount: request.amount ?? payment.amount,
            state: "succeeded",
            ...(request.reason === undefined ? undefined : { reason: request.reason }),
            createdAt: rightNow(),
            updatedAt: rightNow()
          }
          store.refunds = [...store.refunds, refund]
          return Effect.as(
            change(store, payment.id, () => ({ state: payment.state, event: { _tag: "refund_recorded", refund } })),
            refund
          )
        },
        get: (id) => {
          const refund = store.refunds.find((candidate) => candidate.id === id)
          return refund === undefined
            ? Effect.fail(apiError("PaymentNotFound", "refund_not_found", `No refund with id ${id}.`))
            : Effect.succeed(refund)
        },
        counts: () => Effect.succeed(countsOfRefunds(store.refunds))
      },
      payouts: {
        create: (request) => {
          // As in test mode: a number that ends in 0000 belongs to no wallet.
          const wrong = request.recipient.phoneNumber.endsWith("0000")
          const sent = payoutOf(
            {
              to: request.recipient,
              amount: request.amount,
              hoursAgo: 0,
              asked: [1],
              state: wrong ? "failed" : "processing",
              ...(wrong ? { refusal: "recipient_not_found" } : undefined),
              ...(request.reason === undefined ? undefined : { reason: request.reason })
            },
            store.payouts.length + 1
          )
          store.payouts.unshift(sent)
          return wrong ? Effect.fail(apiError("RecipientNotFound", "recipient_not_found", "No wallet has this number.")) : Effect.succeed(sent)
        },
        get: (id): Effect.Effect<Payout, ApiError> => {
          const payout = store.payouts.find((candidate) => candidate.id === id)
          return payout === undefined
            ? Effect.fail(apiError("PayoutNotFound", "payout_not_found", `No payout with id ${id}.`))
            : Effect.succeed(payout)
        },
        list: (query) => Effect.succeed(pageOfPayouts(store.payouts, query ?? {})),
        counts: (query) => Effect.succeed(countsOfPayouts(store.payouts, query ?? {}))
      },
      tokens: {
        create: (_token: TokenCreateRequest) => Effect.succeed<TokenCreateResponse>({ id: tokenIdOf(99) })
      },
      checkouts: {
        create: () => Effect.fail(unsupported("The demo cannot make checkout links. Sign in to make one."))
      },
      access: {
        get: (userId) => Effect.succeed({ userId, products: [], has: () => false })
      },
      checkoutSessions: {
        create: () => Effect.fail(unsupported("The demo cannot open payment pages for shoppers. Sign in to open one."))
      },
      publicCheckoutSessions: {
        get: () => Effect.fail(unsupported("The demo cannot open this payment page. Sign in to use payment pages.")),
        cardTokens: () => Effect.fail(unsupported("The demo cannot take card details. Sign in to take a card payment.")),
        confirm: () => Effect.fail(unsupported("The demo cannot take payments. Sign in to take one."))
      },
      connectorAccounts: {
        list: () => Effect.succeed<ConnectorAccountPageBody>({ data: store.accounts, hasMore: false }),
        create: (account: ConnectorAccountCreateRequest) => {
          // Keys with "wrong" in them stand for keys the provider refuses.
          if (Object.values(account.credentials).some((value) => value.includes("wrong"))) {
            return Effect.fail(apiError("ConnectorAuthFailed", "connector_auth_failed", "The provider refused these keys."))
          }
          const created: ConnectorAccount = {
            id: account.id ?? accountIdOf(store.accounts.length + 1),
            connector: account.connector,
            ...(account.label === undefined ? undefined : { label: account.label }),
            status: account.enabled === false ? "disabled" : "enabled",
            mode: "test",
            createdAt: momentAt(50),
            updatedAt: momentAt(50)
          }
          store.accounts = [...store.accounts, created]
          return Effect.succeed(created)
        },
        update: (id, account: ConnectorAccountUpdateRequest) => {
          const current = store.accounts.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(apiError("ValidationFailed", "connector_not_found", `No connector account ${id}.`))
          }
          const next: ConnectorAccount = {
            ...current,
            ...(account.label === undefined ? undefined : { label: account.label }),
            ...(account.status === undefined ? undefined : { status: account.status }),
            ...(account.feeSchedule === undefined ? undefined : { feeSchedule: account.feeSchedule }),
            updatedAt: momentAt(51)
          }
          store.accounts = store.accounts.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        },
        remove: (id) => {
          const current = store.accounts.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(apiError("ValidationFailed", "connector_not_found", `No connector account ${id}.`))
          }
          if (overviewOf(store).byConnector.some((row) => row.connectorAccountId === id && row.payments > 0)) {
            return Effect.fail(apiError("ConnectorAccountInUse", "connector_account_in_use", "This account has taken money."))
          }
          store.accounts = store.accounts.filter((candidate) => candidate.id !== id)
          return Effect.succeed(current)
        },
        test: (id) => {
          const current = store.accounts.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(apiError("ValidationFailed", "connector_not_found", `No connector account ${id}.`))
          }
          const result: ConnectorAccountTestResult = {
            ok: true,
            checked: true,
            connector: current.connector,
            latencyMs: current.connector === "simulator" ? 12 : 240
          }
          return Effect.succeed(result)
        }
      },
      routing: {
        get: () => Effect.succeed(store.routing),
        put: (config) => {
          store.routing = config
          return Effect.succeed(config)
        },
        simulate: (request) => Effect.succeed(simulateRun(store, request))
      },
      fraud: {
        get: () => Effect.succeed(store.fraud),
        put: (rules) => {
          store.fraud = rules
          return Effect.succeed(rules)
        }
      },
      webhooks: {
        listEndpoints: () =>
          Effect.succeed<WebhookEndpointPageBody>({
            data: store.endpoints.map((endpoint) => {
              const extras: EndpointListExtras = {}
              if (endpoint.description !== undefined) {
                extras.description = endpoint.description
              }
              if (endpoint.stats24h !== undefined) {
                extras.stats24h = endpoint.stats24h
              }
              return {
                id: endpoint.id,
                url: endpoint.url,
                events: endpoint.events,
                status: endpoint.status,
                createdAt: endpoint.createdAt,
                ...extras
              }
            }),
            hasMore: false
          }),
        createEndpoint: (endpoint: WebhookEndpointCreateRequest) => {
          if (!isWebhookAddress(endpoint.url)) {
            return Effect.fail(invalidAddress())
          }
          const secret = `whsec_mock_${ulid(store.endpoints.length)}`
          const created: WebhookEndpoint = {
            id: webhookIdOf(store.endpoints.length + 1),
            url: endpoint.url.trim(),
            ...(endpoint.description === undefined ? undefined : { description: endpoint.description }),
            events: endpoint.events,
            status: "enabled",
            secret,
            stats24h: { succeeded: 0, failed: 0 },
            createdAt: momentAt(52)
          }
          store.endpoints.push(created)
          const result: WebhookEndpointCreated = { endpoint: created, secret }
          return Effect.succeed(result)
        },
        getEndpoint: (id) => {
          const found = store.endpoints.find((endpoint) => endpoint.id === id)
          return found === undefined
            ? Effect.fail(
                apiError("WebhookEndpointNotFound", "webhook_endpoint_not_found", `No endpoint with id ${id}.`)
              )
            : Effect.succeed(found)
        },
        updateEndpoint: (id, request) => {
          const found = store.endpoints.find((endpoint) => endpoint.id === id)
          if (found === undefined) {
            return Effect.fail(
              apiError("WebhookEndpointNotFound", "webhook_endpoint_not_found", `No endpoint with id ${id}.`)
            )
          }
          if (request.url !== undefined && !isWebhookAddress(request.url)) {
            return Effect.fail(invalidAddress())
          }
          const description =
            request.description === undefined
              ? found.description
              : request.description === ""
                ? undefined
                : request.description
          const extras: EndpointUpdateExtras = {}
          if (found.secret !== undefined) {
            extras.secret = found.secret
          }
          if (found.stats24h !== undefined) {
            extras.stats24h = found.stats24h
          }
          if (description !== undefined) {
            extras.description = description
          }
          const updated: WebhookEndpoint = {
            id: found.id,
            url: request.url?.trim() ?? found.url,
            events: request.events ?? found.events,
            status: request.enabled === undefined ? found.status : request.enabled ? "enabled" : "disabled",
            createdAt: found.createdAt,
            ...extras
          }
          store.endpoints = store.endpoints.map((endpoint) => (endpoint.id === id ? updated : endpoint))
          return Effect.succeed(updated)
        },
        rollSecret: (id) => {
          const found = store.endpoints.find((endpoint) => endpoint.id === id)
          if (found === undefined) {
            return Effect.fail(
              apiError("WebhookEndpointNotFound", "webhook_endpoint_not_found", `No endpoint with id ${id}.`)
            )
          }
          const secret = `whsec_rolled_${found.secret?.slice(-6) ?? "new"}`
          store.endpoints = store.endpoints.map((endpoint) =>
            endpoint.id === id ? { ...endpoint, secret } : endpoint
          )
          return Effect.succeed({ secret })
        },
        testEndpoint: (id) => {
          const found = store.endpoints.find((endpoint) => endpoint.id === id)
          if (found === undefined) {
            return Effect.fail(
              apiError("WebhookEndpointNotFound", "webhook_endpoint_not_found", `No endpoint with id ${id}.`)
            )
          }
          const delivery: WebhookDelivery = {
            id: `whd_${ulid(200 + store.deliveries.length)}`,
            endpointId: id,
            eventId: eventIdOf(900 + store.deliveries.length),
            eventType: "webhook.test",
            status: "pending",
            attempts: 0,
            createdAt: momentAt(0),
            updatedAt: momentAt(0)
          }
          store.deliveries = [delivery, ...store.deliveries]
          return Effect.succeed(delivery)
        },
        listDeliveries: (id, query) => {
          const rows = store.deliveries
            .filter((delivery) => delivery.endpointId === id)
            .slice(0, query?.limit ?? 50)
          return Effect.succeed({ data: rows, hasMore: false })
        },
        listEvents: (query) => {
          const needle = (query?.q ?? "").trim().toLowerCase()
          const events =
            needle === ""
              ? store.events
              : store.events.filter((event) => eventSearchText(event).includes(needle))
          const page: PaymentEventPage = { data: events.slice().reverse(), hasMore: false }
          return Effect.succeed(page)
        },
        replayDelivery: (id) => {
          const delivery = store.deliveries.find((candidate) => candidate.id === id)
          if (delivery === undefined) {
            return Effect.fail(
              apiError("WebhookDeliveryNotFound", "webhook_delivery_not_found", `No delivery with id ${id}.`)
            )
          }
          if (delivery.status === "succeeded") {
            return Effect.fail(
              apiError(
                "WebhookDeliveryNotReplayable",
                "webhook_delivery_not_replayable",
                `The delivery ${id} already succeeded, so it cannot be replayed.`
              )
            )
          }
          const eventTypePart: DeliveryEventTypePart = {}
          if (delivery.eventType !== undefined) {
            eventTypePart.eventType = delivery.eventType
          }
          const replayed: WebhookDelivery = {
            id: `whd_${ulid(300 + store.deliveries.length)}`,
            endpointId: delivery.endpointId,
            eventId: delivery.eventId,
            status: "pending",
            attempts: 0,
            createdAt: momentAt(0),
            updatedAt: momentAt(0),
            ...eventTypePart
          }
          store.deliveries = [replayed, ...store.deliveries]
          return Effect.succeed(replayed)
        }
      },
      errors: {
        taxonomy: () => Effect.succeed<ErrorTaxonomyResponse>(taxonomyResponse)
      },
      apiKeys: {
        list: () => Effect.succeed<SellerApiKeyPage>({ data: store.keys, hasMore: false }),
        create: (request) => {
          const id = keyIdOf(store.nextKey)
          const n = store.nextKey
          store.nextKey += 1
          const body = Array.from({ length: 64 }, (_, index) => "0123456789abcdef"[(n * 7 + index * 13) % 16]).join("")
          const plaintext = `${request.kind === "secret" ? "sk" : "pk"}_test_${body}`
          const created: SellerApiKey = {
            id,
            kind: request.kind,
            mode: "test",
            prefix: plaintext.slice(0, 12),
            status: "active",
            createdAt: momentAt(0)
          }
          store.keys = [created, ...store.keys]
          return Effect.succeed<SellerApiKeyCreated>({ ...created, plaintext })
        },
        revoke: (id) => {
          const found = store.keys.find((key) => key.id === id)
          if (found === undefined) {
            return Effect.fail(apiError("ValidationFailed", "validation_failed", "That key does not exist."))
          }
          const next: SellerApiKey = { ...found, status: "revoked" }
          store.keys = store.keys.map((key) => (key.id === id ? next : key))
          return Effect.succeed(next)
        }
      },
      analytics: {
        overview: (query) => Effect.succeed(overviewOf(store, query))
      },
      pspWebhooks: {
        receive: () => Effect.fail(unsupported("The demo cannot receive provider events. Sign in to receive them."))
      },
      products: {
        create: (request: ProductCreateRequest) => {
          const product: Product = {
            id: productIdOf(store.products.length + 10),
            merchantId,
            name: request.name,
            ...(request.description === undefined ? undefined : { description: request.description }),
            ...(request.imageUrl === undefined ? undefined : { imageUrl: request.imageUrl }),
            active: request.active ?? true,
            createdAt: momentAt(1),
            updatedAt: momentAt(1)
          }
          store.products = [product, ...store.products]
          return Effect.succeed(product)
        },
        list: () =>
          Effect.succeed({
            data: store.products
              .toSorted((left, right) => compareDescending(left.id, right.id))
              .map((product) => productViewOf(store, product)),
            hasMore: false
          }),
        get: (id): Effect.Effect<ProductView, ApiError> => {
          const product = store.products.find((candidate) => candidate.id === id)
          return product === undefined ? Effect.fail(notFound(id)) : Effect.succeed(productViewOf(store, product))
        },
        update: (id: ProductId, request: ProductUpdateRequest) => {
          const current = store.products.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(notFound(id))
          }
          const next: Product = {
            ...current,
            name: request.name === undefined ? current.name : request.name,
            ...(request.description === undefined
              ? current.description === undefined
                ? undefined
                : { description: current.description }
              : request.description === null
                ? undefined
                : { description: request.description }),
            ...(request.imageUrl === undefined
              ? current.imageUrl === undefined
                ? undefined
                : { imageUrl: current.imageUrl }
              : request.imageUrl === null
                ? undefined
                : { imageUrl: request.imageUrl }),
            active: request.active ?? current.active,
            updatedAt: momentAt(1)
          }
          store.products = store.products.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        },
        remove: (id: ProductId) => {
          const current = store.products.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(notFound(id))
          }
          const next: Product = { ...current, active: false, updatedAt: momentAt(1) }
          store.products = store.products.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        },
        createPrice: (id: ProductId, request: PriceCreateRequest) => {
          if (!store.products.some((candidate) => candidate.id === id)) {
            return Effect.fail(notFound(id))
          }
          const [first] = request.currencyPrices
          if (first === undefined) {
            return Effect.fail(notFound(id))
          }
          const priceId = priceIdOf(store.prices.length + 10)
          const price: Price = {
            id: priceId,
            productId: id,
            type: request.type,
            ...(request.interval === undefined ? undefined : { interval: request.interval }),
            mainCurrency: first.currency,
            convertOtherCurrencies: request.convertOtherCurrencies ?? true,
            active: true,
            currencyPrices: request.currencyPrices.map((entry) => ({ priceId, amount: entry })),
            createdAt: momentAt(1),
            updatedAt: momentAt(1)
          }
          store.prices = [...store.prices, price]
          return Effect.succeed(price)
        },
        listPrices: (id: ProductId, query?: { readonly limit?: number }): Effect.Effect<{
          readonly data: ReadonlyArray<Price>
          readonly hasMore: boolean
        }> =>
          Effect.succeed({
            data: store.prices.filter((price) => price.productId === id).slice(0, query?.limit ?? 100),
            hasMore: false
          }),
        listImages: (id: ProductId): Effect.Effect<{ readonly data: ReadonlyArray<string> }> =>
          Effect.succeed({ data: store.images[id] ?? [] }),
        replaceImages: (id: ProductId, request: { readonly urls: ReadonlyArray<string> }) => {
          store.images = { ...store.images, [id]: [...request.urls] }
          return Effect.succeed({ data: request.urls })
        }
      },
      media: {
        uploadProductImage: (_id: ProductId, file: File) =>
          Effect.tryPromise({
            try: async () => {
              const url = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader()
                reader.addEventListener("load", () => resolve(String(reader.result)))
                reader.addEventListener("error", () => reject(new Error("the picture could not be read")))
                reader.readAsDataURL(file)
              })
              return { url }
            },
            catch: () =>
              new RequestFailed({ reason: "transport", message: "The picture could not be read." })
          })
      },
      prices: {
        update: (id: PriceId, request: PriceUpdateRequest) => {
          const current = store.prices.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(notFound(id))
          }
          const next: Price = {
            ...current,
            convertOtherCurrencies: request.convertOtherCurrencies ?? current.convertOtherCurrencies,
            active: request.active ?? current.active,
            updatedAt: momentAt(1)
          }
          store.prices = store.prices.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        },
        remove: (id: PriceId) => {
          const current = store.prices.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(notFound(id))
          }
          const next: Price = { ...current, active: false, updatedAt: momentAt(1) }
          store.prices = store.prices.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        },
        replaceCurrencyPrices: (id: PriceId, request: CurrencyPricesReplaceRequest) => {
          const current = store.prices.find((candidate) => candidate.id === id)
          if (current === undefined) {
            return Effect.fail(notFound(id))
          }
          const [first] = request.currencyPrices
          if (first === undefined) {
            return Effect.fail(notFound(id))
          }
          const next: Price = {
            ...current,
            mainCurrency: first.currency,
            currencyPrices: request.currencyPrices.map((entry) => ({ priceId: id, amount: entry })),
            updatedAt: momentAt(1)
          }
          store.prices = store.prices.map((candidate) => (candidate.id === id ? next : candidate))
          return Effect.succeed(next)
        }
      },
      publicProducts: {
        quote: (_id: ProductId, _query?: PublicQuoteQuery): Effect.Effect<PublicQuote, RequestFailed> =>
          Effect.fail(unsupported("The demo cannot price this product for a shopper. Sign in to use payment pages.")),
        pay: () => Effect.fail(unsupported("The demo cannot take payments. Sign in to take one."))
      },
      subscriptions: {
        list: (query?: SubscriptionListQuery): Effect.Effect<SubscriptionPage, RequestFailed> => {
          const rows = foundSubscriptions(store, query ?? {})
            .filter((entry) => query?.state === undefined || entry.state === query.state)
            .slice(0, query?.limit ?? 100)
          return Effect.succeed({ data: rows, hasMore: false })
        },
        counts: (query?: SubscriptionCountsQuery): Effect.Effect<SubscriptionCounts, RequestFailed> => {
          const found = foundSubscriptions(store, query ?? {})
          const countOf = (state: Subscription["state"]): number =>
            found.filter((entry) => entry.state === state).length
          const paying = found.filter(
            (entry) => entry.state === "active" || entry.state === "canceling"
          )
          const amount = paying.reduce((total, entry) => total + entry.amount.amount, 0n)
          return Effect.succeed({
            all: found.length,
            active: countOf("active"),
            pastDue: countOf("past_due"),
            canceling: countOf("canceling"),
            ended: countOf("ended"),
            mrr: { currency: "NGN", amount }
          })
        },
        get: (id: SubscriptionId): Effect.Effect<SubscriptionDetail, RequestFailed> => {
          const subscription = store.subscriptions.find((entry) => entry.id === id)
          if (subscription === undefined) {
            return Effect.fail(unsupported("The demo has no subscription with that ID. Pick one from the list."))
          }
          const periods = store.subscriptionPeriods.filter(
            (entry) => entry.subscriptionId === id
          )
          const renewals: ReadonlyArray<RenewalAttempt> = []
          const payments = store.payments
            .filter((payment) => payment.metadata["subscription_id"] === id)
            .map((payment) => ({
              paymentId: payment.id,
              periodIndex: periods.find((period) => period.paymentId === payment.id)?.index ?? subscription.periodIndex,
              state: payment.state,
              amount: payment.amount,
              createdAt: payment.createdAt
            }))
            .toSorted((left, right) => DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt))
          return Effect.succeed({ subscription: subscriptionViewOf(store, subscription), periods, renewals, payments })
        },
        cancel: (id: SubscriptionId): Effect.Effect<Subscription, RequestFailed> => {
          const subscription = store.subscriptions.find((entry) => entry.id === id)
          if (subscription === undefined) {
            return Effect.fail(unsupported("The demo has no subscription with that ID. Pick one from the list."))
          }
          const next: Subscription = {
            ...subscription,
            state: "canceling",
            cancelAtPeriodEnd: true
          }
          store.subscriptions = store.subscriptions.map((entry) =>
            entry.id === id ? next : entry
          )
          return Effect.succeed(next)
        }
      },
      publicSubscriptions: {
        get: (_token: string): Effect.Effect<SubscriberView, RequestFailed> =>
          Effect.fail(unsupported("The demo cannot show a subscriber their subscription. Sign in to use subscriber links.")),
        cancel: (_token: string): Effect.Effect<SubscriberView, RequestFailed> =>
          Effect.fail(unsupported("The demo cannot cancel a subscription from a subscriber link. Sign in to use subscriber links.")),
        renewal: () => Effect.fail(unsupported("The demo cannot take renewal payments. Sign in to take one."))
      },
      reconciliation: {
        start: (request: ReconciliationRunRequest) => {
          const account =
            request.connectorAccountId === undefined
              ? store.accounts.find((candidate) => candidate.status === "enabled")
              : store.accounts.find((candidate) => candidate.id === request.connectorAccountId)
          if (account === undefined) {
            return Effect.fail(
              apiError("ValidationFailed", "validation_failed", "No provider account matches.")
            )
          }
          const existing = store.reconciliationRuns.find(
            (run) => run.connectorAccountId === account.id && run.day === request.date
          )
          const run: ReconciliationRun = {
            id: existing?.id ?? runIdOf(store.reconciliationRuns.length + 1),
            connectorAccountId: account.id,
            day: request.date,
            state: "pending",
            checked: 0,
            matched: 0,
            mismatches: 0,
            startedAt: momentAt(0)
          }
          store.reconciliationRuns = existing === undefined
            ? [run, ...store.reconciliationRuns]
            : store.reconciliationRuns.map((candidate) => (candidate.id === run.id ? run : candidate))
          return Effect.succeed<ReconciliationRunsStarted>({ runs: [run] })
        },
        listRuns: (query): Effect.Effect<ReconciliationRunPage, RequestFailed> =>
          Effect.succeed(pageOfRuns(store.reconciliationRuns, query ?? {})),
        listMismatches: (query): Effect.Effect<ReconciliationMismatchPage, RequestFailed> =>
          Effect.succeed(pageOfMismatches(store.reconciliationMismatches, query ?? {})),
        countMismatches: (
          query?: ReconciliationMismatchCountQuery
        ): Effect.Effect<ReconciliationMismatchCounts, RequestFailed> =>
          Effect.succeed(
            countsOfMismatches(
              store.reconciliationMismatches
                .filter((mismatch) => query?.run === undefined || mismatch.runId === query.run)
                .filter((mismatch) => query?.kind === undefined || mismatch.kind === query.kind)
            )
          ),
        resolve: (id, request: ReconciliationResolveRequest) => {
          const current = store.reconciliationMismatches.find((mismatch) => mismatch.id === id)
          if (current === undefined) {
            return Effect.fail(
              apiError(
                "ReconciliationMismatchNotFound",
                "reconciliation_mismatch_not_found",
                `No difference with id ${id}.`
              )
            )
          }
          const resolved: ReconciliationMismatch = {
            ...current,
            state: "resolved",
            note: request.note,
            resolvedBy: merchantId,
            resolvedAt: momentAt(0)
          }
          store.reconciliationMismatches = store.reconciliationMismatches.map((mismatch) =>
            mismatch.id === id ? resolved : mismatch
          )
          return Effect.succeed(resolved)
        }
      }
    })
  })

// One store per Layer build: two pages mounted together share it, as the live
// API would, and a rebuilt layer starts from the seed again.
export const layerMock = Layer.suspend(() => buildClient(seedStore()))

export const layerMockNew = Layer.suspend(() => buildClient(newStore()))
