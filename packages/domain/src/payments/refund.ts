import { Schema } from "effect"
import { ProviderFee } from "../fees.ts"
import { PaymentId, RefundId } from "../ids.ts"
import { Money } from "../money.ts"
import { Timestamp } from "../time.ts"
import { RefundState } from "./states.ts"

export const Refund = Schema.Struct({
  id: RefundId,
  intentId: PaymentId,
  amount: Money,
  state: RefundState,
  reason: Schema.optionalKey(Schema.String),
  fee: Schema.optionalKey(ProviderFee),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type Refund = typeof Refund.Type
