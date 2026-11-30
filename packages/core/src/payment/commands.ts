import type {
  CaptureMode,
  DomainError,
  EventId,
  FraudCheck,
  MerchantId,
  Money,
  NextAction,
  PaymentAttempt,
  PaymentId,
  ProviderFee,
  PaymentMethod,
  Recovery,
  RefundId,
  Timestamp
} from "@zepay/domain"

export interface PaymentCommandEnvelope {
  readonly intentId: PaymentId
  readonly eventId: EventId
  readonly occurredAt: Timestamp
}

export interface CreatePaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "create_payment"
  readonly merchantId: MerchantId
  readonly amount: Money
  readonly captureMode: CaptureMode
  readonly paymentMethod?: PaymentMethod
  readonly offSession?: boolean
  readonly description?: string
  readonly metadata: Readonly<Record<string, string>>
}

export interface AttachPaymentMethodCommand extends PaymentCommandEnvelope {
  readonly _tag: "attach_payment_method"
  readonly paymentMethod: PaymentMethod
}

export interface ConfirmPaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "confirm_payment"
}

export interface RecordFraudCheckCommand extends PaymentCommandEnvelope {
  readonly _tag: "record_fraud_check"
  readonly check: FraudCheck
}

export interface RecordAttemptCommand extends PaymentCommandEnvelope {
  readonly _tag: "record_attempt"
  readonly attempt: PaymentAttempt
}

export interface AuthorizePaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "authorize_payment"
  readonly amount: Money
}

export interface RequireActionCommand extends PaymentCommandEnvelope {
  readonly _tag: "require_action"
  readonly nextAction: NextAction
}

export interface CompleteActionCommand extends PaymentCommandEnvelope {
  readonly _tag: "complete_action"
}

export interface CapturePaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "capture_payment"
  readonly amount: Money
}

export interface RequestRefundCommand extends PaymentCommandEnvelope {
  readonly _tag: "request_refund"
  readonly refundId: RefundId
  readonly amount: Money
  readonly reason?: string
}

export const settledRefundStates = ["succeeded", "failed"] as const

export type SettledRefundState = (typeof settledRefundStates)[number]

export interface SettleRefundCommand extends PaymentCommandEnvelope {
  readonly _tag: "settle_refund"
  readonly refundId: RefundId
  readonly state: SettledRefundState
  readonly fee?: ProviderFee
}

export interface CancelPaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "cancel_payment"
  readonly reason?: string
}

export interface FailPaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "fail_payment"
  readonly error: DomainError
}

export interface ScheduleRecoveryCommand extends PaymentCommandEnvelope {
  readonly _tag: "schedule_recovery"
  readonly recovery: Recovery
}

export interface ResumeRecoveryCommand extends PaymentCommandEnvelope {
  readonly _tag: "resume_recovery"
}

export interface RecoverPaymentCommand extends PaymentCommandEnvelope {
  readonly _tag: "recover_payment"
  readonly amount: Money
}

export const PaymentCommand = [
  "create_payment",
  "attach_payment_method",
  "confirm_payment",
  "record_fraud_check",
  "record_attempt",
  "authorize_payment",
  "require_action",
  "complete_action",
  "capture_payment",
  "request_refund",
  "settle_refund",
  "cancel_payment",
  "fail_payment",
  "schedule_recovery",
  "resume_recovery",
  "recover_payment"
] as const

export type PaymentCommandTag = (typeof PaymentCommand)[number]

export type PaymentCommand =
  | CreatePaymentCommand
  | AttachPaymentMethodCommand
  | ConfirmPaymentCommand
  | RecordFraudCheckCommand
  | RecordAttemptCommand
  | AuthorizePaymentCommand
  | RequireActionCommand
  | CompleteActionCommand
  | CapturePaymentCommand
  | RequestRefundCommand
  | SettleRefundCommand
  | CancelPaymentCommand
  | FailPaymentCommand
  | ScheduleRecoveryCommand
  | ResumeRecoveryCommand
  | RecoverPaymentCommand
