import { Schema } from "effect"
import { FraudCheck } from "../fraud.ts"
import { MerchantId, PaymentId } from "../ids.ts"
import { Money } from "../money.ts"
import { Timestamp } from "../time.ts"
import { PaymentAttempt } from "./attempt.ts"
import { PaymentMethod } from "./payment-method.ts"
import { Recovery } from "./recovery.ts"
import { CaptureMode, PaymentState } from "./states.ts"

export const PaymentIntent = Schema.Struct({
  id: PaymentId,
  merchantId: MerchantId,
  amount: Money,
  captureMode: CaptureMode,
  state: PaymentState,
  paymentMethod: Schema.optionalKey(PaymentMethod),
  // True only for a payment the merchant may charge without the shopper, which
  // is what makes a soft decline recoverable rather than final.
  offSession: Schema.optionalKey(Schema.Boolean),
  recovery: Schema.optionalKey(Recovery),
  fraud: Schema.optionalKey(FraudCheck),
  attempts: Schema.Array(PaymentAttempt),
  description: Schema.optionalKey(Schema.String),
  metadata: Schema.Record(Schema.String, Schema.String),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type PaymentIntent = typeof PaymentIntent.Type
