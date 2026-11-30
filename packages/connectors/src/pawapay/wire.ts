import { Schema } from "effect"

const MajorAmount = Schema.Union([Schema.String, Schema.Number])

export const PawapayFailureReason = Schema.Struct({
  failureCode: Schema.String,
  failureMessage: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type PawapayFailureReason = typeof PawapayFailureReason.Type

export const PawapayDeposit = Schema.Struct({
  depositId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  amount: Schema.optionalKey(Schema.NullOr(MajorAmount)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason)),
  created: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type PawapayDeposit = typeof PawapayDeposit.Type

/** `POST /v2/deposits` answers the request itself, with no `data` wrapper. */
export const PawapayDepositAnswer = Schema.Struct({
  depositId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason))
})

export type PawapayDepositAnswer = typeof PawapayDepositAnswer.Type

/** `GET /v2/deposits/{id}` wraps the deposit and says whether it exists. */
export const PawapayDepositRead = Schema.Struct({
  status: Schema.String,
  data: Schema.optionalKey(PawapayDeposit)
})

export type PawapayDepositRead = typeof PawapayDepositRead.Type

export const PawapayRefund = Schema.Struct({
  refundId: Schema.optionalKey(Schema.String),
  depositId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  amount: Schema.optionalKey(Schema.NullOr(MajorAmount)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason)),
  created: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type PawapayRefund = typeof PawapayRefund.Type

export const PawapayRefundAnswer = Schema.Struct({
  refundId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason))
})

export type PawapayRefundAnswer = typeof PawapayRefundAnswer.Type

export const PawapayRefundRead = Schema.Struct({
  status: Schema.String,
  data: Schema.optionalKey(PawapayRefund)
})

export type PawapayRefundRead = typeof PawapayRefundRead.Type

export const PawapayPayout = Schema.Struct({
  payoutId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  amount: Schema.optionalKey(Schema.NullOr(MajorAmount)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason)),
  created: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type PawapayPayout = typeof PawapayPayout.Type

export const PawapayPayoutAnswer = Schema.Struct({
  payoutId: Schema.optionalKey(Schema.String),
  status: Schema.String,
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason))
})

export type PawapayPayoutAnswer = typeof PawapayPayoutAnswer.Type

export const PawapayPayoutRead = Schema.Struct({
  status: Schema.String,
  data: Schema.optionalKey(PawapayPayout)
})

export type PawapayPayoutRead = typeof PawapayPayoutRead.Type

export const PawapayPublicKey = Schema.Struct({
  id: Schema.String,
  key: Schema.String
})

export type PawapayPublicKey = typeof PawapayPublicKey.Type

export const PawapayPublicKeys = Schema.Array(PawapayPublicKey)

export const PawapayWebhookBody = Schema.Struct({
  depositId: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  failureReason: Schema.optionalKey(Schema.NullOr(PawapayFailureReason)),
  created: Schema.optionalKey(Schema.NullOr(Schema.String)),
  data: Schema.optionalKey(Schema.Struct({ depositId: Schema.optionalKey(Schema.String) }))
})

export type PawapayWebhookBody = typeof PawapayWebhookBody.Type
