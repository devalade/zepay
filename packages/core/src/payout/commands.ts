import type {
  DomainError,
  EventId,
  MerchantId,
  Money,
  PayoutAttempt,
  PayoutId,
  ProviderFee,
  Recipient,
  Timestamp
} from "@zepay/domain"

export interface PayoutCommandEnvelope {
  readonly payoutId: PayoutId
  readonly eventId: EventId
  readonly occurredAt: Timestamp
}

export interface CreatePayoutCommand extends PayoutCommandEnvelope {
  readonly _tag: "create_payout"
  readonly merchantId: MerchantId
  readonly amount: Money
  readonly recipient: Recipient
  readonly reason?: string
}

export interface RecordPayoutAttemptCommand extends PayoutCommandEnvelope {
  readonly _tag: "record_payout_attempt"
  readonly attempt: PayoutAttempt
}

export interface SettlePayoutSucceededCommand extends PayoutCommandEnvelope {
  readonly _tag: "settle_payout_succeeded"
  readonly fee?: ProviderFee
}

export interface SettlePayoutFailedCommand extends PayoutCommandEnvelope {
  readonly _tag: "settle_payout_failed"
  readonly failureReason: string
  readonly error?: DomainError
}

export type PayoutCommand =
  | CreatePayoutCommand
  | RecordPayoutAttemptCommand
  | SettlePayoutSucceededCommand
  | SettlePayoutFailedCommand
