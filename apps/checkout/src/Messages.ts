import { UiSchema } from "@effect/ui"
import { MobileMoneyProvider, PaymentIntent, TokenId } from "@zepay/domain"
import { Schema } from "effect"
import { CheckoutFailure } from "./domain/Failure.ts"

export const MethodKind = Schema.Literals(["card", "mobile_money"])

export type MethodKind = typeof MethodKind.Type

export const CheckoutMessage = UiSchema.TaggedEnum({
  SucceededLoadPayment: { payment: PaymentIntent },
  FailedLoadPayment: { failure: CheckoutFailure },
  PickedMethod: { method: MethodKind },
  UpdatedCardNumber: { value: Schema.Redacted(Schema.String) },
  UpdatedCardExpiry: { value: Schema.String },
  UpdatedCardSecurityCode: { value: Schema.Redacted(Schema.String) },
  UpdatedCardHolder: { value: Schema.String },
  UpdatedMobileProvider: { provider: MobileMoneyProvider },
  UpdatedMobileNumber: { value: Schema.String },
  SubmittedCardPayment: {},
  SubmittedMobilePayment: {},
  SubmittedPayment: {},
  SucceededTokenizeCard: { token: TokenId },
  FailedTokenizeCard: { failure: CheckoutFailure },
  SucceededConfirmPayment: { payment: PaymentIntent },
  FailedConfirmPayment: { failure: CheckoutFailure },
  UpdatedCode: { code: Schema.String },
  SubmittedCode: {},
  TickedPoll: {},
  ClickedCheckStatus: {},
  SucceededRefreshPayment: { payment: PaymentIntent },
  FailedRefreshPayment: { failure: CheckoutFailure }
})

export type CheckoutMessage = typeof CheckoutMessage.Type
