import { UiSchema } from "@effect/ui"
import { CheckoutSummary } from "@zepay/api-spec"
import { MobileMoneyProvider, PaymentIntent, TokenId } from "@zepay/domain"
import { Schema } from "effect"
import { CheckoutFailure } from "./domain/Failure.ts"

export const MethodKind = Schema.Literals(["card", "mobile_money", "bank"])

export type MethodKind = typeof MethodKind.Type

export const CheckoutMessage = UiSchema.TaggedEnum({
  SucceededLoadCheckout: { payment: PaymentIntent, summary: CheckoutSummary },
  FailedLoadPayment: { failure: CheckoutFailure },
  ToggledSummary: {},
  ClickedBack: {},
  PickedPicture: { index: Schema.Int },
  PressedPicture: { x: Schema.Int },
  ReleasedPicture: { x: Schema.Int },
  PickedMethod: { method: MethodKind },
  UpdatedCardNumber: { value: Schema.Redacted(Schema.String) },
  UpdatedCardExpiry: { value: Schema.String },
  UpdatedCardSecurityCode: { value: Schema.Redacted(Schema.String) },
  UpdatedCardHolder: { value: Schema.String },
  UpdatedMobileProvider: { provider: MobileMoneyProvider },
  UpdatedMobileNumber: { value: Schema.String },
  SubmittedCardPayment: {},
  SubmittedMobilePayment: {},
  SubmittedBankPayment: {},
  SubmittedPayment: {},
  SucceededTokenizeCard: { token: TokenId },
  FailedTokenizeCard: { failure: CheckoutFailure },
  SucceededConfirmPayment: { payment: PaymentIntent },
  FailedConfirmPayment: { failure: CheckoutFailure },
  TickedPoll: {},
  ClickedCheckStatus: {},
  SucceededRefreshPayment: { payment: PaymentIntent },
  FailedRefreshPayment: { failure: CheckoutFailure }
})

export type CheckoutMessage = typeof CheckoutMessage.Type
