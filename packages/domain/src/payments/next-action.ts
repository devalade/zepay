import { Schema } from "effect"

export const RedirectToUrl = Schema.TaggedStruct("redirect_to_url", {
  url: Schema.String,
  returnUrl: Schema.optionalKey(Schema.String)
})

export type RedirectToUrl = typeof RedirectToUrl.Type

export const DisplayOtp = Schema.TaggedStruct("display_otp", {
  message: Schema.String
})

export type DisplayOtp = typeof DisplayOtp.Type

export const AwaitMobileConfirmation = Schema.TaggedStruct("await_mobile_confirmation", {
  message: Schema.String
})

export type AwaitMobileConfirmation = typeof AwaitMobileConfirmation.Type

export const NextAction = Schema.Union([RedirectToUrl, DisplayOtp, AwaitMobileConfirmation])

export type NextAction = typeof NextAction.Type
