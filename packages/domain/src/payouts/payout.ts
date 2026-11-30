import { Schema } from "effect"
import { ConnectorError } from "../errors/connector.ts"
import { ProviderFee } from "../fees.ts"
import { AttemptId, ConnectorAccountId, MerchantId, PayoutId } from "../ids.ts"
import { Money } from "../money.ts"
import { Timestamp } from "../time.ts"
import { MobileMoneyProvider } from "../payments/payment-method.ts"
import { RoutingDecision } from "../payments/routing.ts"

export const payoutStates = ["pending", "processing", "succeeded", "failed"] as const

export const PayoutState = Schema.Literals(payoutStates)

export type PayoutState = typeof PayoutState.Type

/**
 * The person a payout goes to. `country` decides which provider accounts may
 * take it, and `network` is the mobile money operator named in the merchant's
 * own words; each adapter translates both.
 */
export const Recipient = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  phoneNumber: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  network: MobileMoneyProvider,
  country: Schema.String.pipe(
    Schema.check(Schema.isPattern(/^[A-Z]{2}$/)),
    Schema.check(Schema.isMinLength(2))
  )
})

export type Recipient = typeof Recipient.Type

/**
 * `rejected` and `failed` both end an attempt without money moving, but only a
 * `rejected` one was refused before the provider accepted the payout, so only
 * that one may be tried at another provider account.
 */
export const payoutAttemptResults = ["accepted", "succeeded", "failed", "rejected"] as const

export const PayoutAttemptResult = Schema.Literals(payoutAttemptResults)

export type PayoutAttemptResult = typeof PayoutAttemptResult.Type

export const PayoutAttempt = Schema.Struct({
  id: AttemptId,
  payoutId: PayoutId,
  connectorAccountId: ConnectorAccountId,
  result: PayoutAttemptResult,
  routingDecision: Schema.optionalKey(RoutingDecision),
  reference: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(ConnectorError),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type PayoutAttempt = typeof PayoutAttempt.Type

export const Payout = Schema.Struct({
  id: PayoutId,
  merchantId: MerchantId,
  amount: Money,
  recipient: Recipient,
  state: PayoutState,
  attempts: Schema.Array(PayoutAttempt),
  /** What the merchant said this payout is for. */
  reason: Schema.optionalKey(Schema.String),
  /** The provider's refusal code, once the payout ended as failed. */
  failureReason: Schema.optionalKey(Schema.String),
  fee: Schema.optionalKey(ProviderFee),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type Payout = typeof Payout.Type

export const isPayoutSettled = (payout: Payout): boolean =>
  payout.state === "succeeded" || payout.state === "failed"
