import { Option, Schema } from "effect"
import { CurrencyCode, fromMinor, makeMoney, toMinor } from "@zepay/domain"
import type { DeclineCode, Money, NextAction, RefundState } from "@zepay/domain"
import type { ConnectorSyncStatus } from "../protocol.ts"
import { declineCodeOf } from "./declines.ts"

/**
 * Flutterwave sends amounts in major units, as a JSON number in most responses
 * and as a string in a few. Both are read as text and converted without ever
 * passing through a float amount.
 */
const MajorAmount = Schema.Union([Schema.Number, Schema.String])

const unreachable = (value: never): never => value

const Identifier = Schema.Union([Schema.Number, Schema.String])

const NullableString = Schema.NullOr(Schema.String)

const Authorization = Schema.Struct({
  mode: Schema.optionalKey(NullableString),
  redirect: Schema.optionalKey(NullableString),
  redirect_url: Schema.optionalKey(NullableString)
})

const Meta = Schema.Struct({
  authorization: Schema.optionalKey(Schema.NullOr(Authorization))
})

export const FlutterwaveCharge = Schema.Struct({
  id: Identifier,
  tx_ref: Schema.optionalKey(NullableString),
  flw_ref: Schema.String,
  amount: MajorAmount,
  charged_amount: Schema.optionalKey(Schema.NullOr(MajorAmount)),
  app_fee: Schema.optionalKey(Schema.NullOr(MajorAmount)),
  currency: CurrencyCode,
  status: Schema.String,
  processor_response: Schema.optionalKey(NullableString),
  payment_type: Schema.optionalKey(NullableString),
  auth_model: Schema.optionalKey(NullableString),
  redirect_url: Schema.optionalKey(NullableString),
  created_at: Schema.optionalKey(NullableString),
  meta: Schema.optionalKey(Schema.NullOr(Meta))
})

export type FlutterwaveCharge = typeof FlutterwaveCharge.Type

export const FlutterwaveRefund = Schema.Struct({
  id: Identifier,
  tx_id: Schema.optionalKey(Identifier),
  flw_ref: Schema.optionalKey(NullableString),
  amount_refunded: MajorAmount,
  status: Schema.String,
  created_at: Schema.optionalKey(NullableString)
})

export type FlutterwaveRefund = typeof FlutterwaveRefund.Type

export const FlutterwaveRefundRead = Schema.Struct({
  id: Identifier,
  transaction_id: Schema.optionalKey(Identifier),
  amount_refunded: MajorAmount,
  status: Schema.String,
  created_at: Schema.optionalKey(NullableString)
})

export type FlutterwaveRefundRead = typeof FlutterwaveRefundRead.Type

export const FlutterwaveRefundWebhook = Schema.Struct({
  id: Identifier,
  amount_refunded: Schema.optionalKey(MajorAmount),
  AmountRefunded: Schema.optionalKey(MajorAmount),
  status: Schema.String,
  transaction_id: Schema.optionalKey(Identifier),
  TransactionId: Schema.optionalKey(Identifier),
  created_at: Schema.optionalKey(NullableString),
  createdAt: Schema.optionalKey(NullableString),
  updatedAt: Schema.optionalKey(NullableString)
})

export type FlutterwaveRefundWebhook = typeof FlutterwaveRefundWebhook.Type

export type ChargeReading =
  | { readonly _tag: "succeeded"; readonly amount: Money }
  | { readonly _tag: "pending"; readonly amount: Money; readonly nextAction: NextAction | null }
  | {
      readonly _tag: "declined"
      readonly declineCode: DeclineCode
      readonly rawCode: string
      readonly rawMessage: string
    }
  | { readonly _tag: "canceled" }
  | { readonly _tag: "unrecognised" }

export const moneyFrom = (value: number | string, currency: CurrencyCode): Option.Option<Money> => {
  const decimal = typeof value === "number" ? String(value) : value
  return Option.map(toMinor(decimal, currency), (amount) => makeMoney(amount, currency))
}

export const feeOf = (charge: FlutterwaveCharge): Option.Option<Money> =>
  charge.app_fee === null || charge.app_fee === undefined
    ? Option.none()
    : moneyFrom(charge.app_fee, charge.currency)

export const majorAmountOf = (money: Money): string => {
  const exact = fromMinor(money.amount, money.currency)
  return exact.includes(".") ? exact.replace(/\.?0+$/, "") : exact
}

const textOr = (value: string | null | undefined, fallback: string): string => {
  if (value === undefined || value === null || value === "") {
    return fallback
  }
  return value
}

const redirectOf = (charge: FlutterwaveCharge): string | null => {
  const direct = charge.redirect_url
  if (direct !== undefined && direct !== null && direct !== "") {
    return direct
  }
  const authorization = charge.meta?.authorization
  const nested = authorization?.redirect ?? authorization?.redirect_url
  return nested !== undefined && nested !== null && nested !== "" ? nested : null
}

const isMobileMoneyType = (paymentType: string): boolean =>
  paymentType === "mpesa" || paymentType.startsWith("mobilemoney")

const messageOf = (charge: FlutterwaveCharge): string =>
  textOr(charge.processor_response, "Complete the payment with Flutterwave")

/**
 * How the customer finishes a charge Flutterwave left open. A payload with none
 * of these signals still needs an action after `authorize`, so callers fall
 * back to an OTP prompt rather than inventing a payment state.
 */
const nextActionSignalOf = (charge: FlutterwaveCharge): NextAction | null => {
  const redirect = redirectOf(charge)
  if (redirect !== null) {
    return { _tag: "redirect_to_url", url: redirect }
  }
  if (isMobileMoneyType(charge.payment_type ?? "")) {
    return { _tag: "await_mobile_confirmation", message: messageOf(charge) }
  }
  const mode = charge.meta?.authorization?.mode ?? charge.auth_model ?? ""
  return mode === "otp" || mode === "pin" ? { _tag: "display_otp", message: messageOf(charge) } : null
}

export const chargeReadingOf = (charge: FlutterwaveCharge, fallbackMessage: string): ChargeReading => {
  switch (charge.status.toLowerCase()) {
    case "successful":
    case "success": {
      const amount = moneyFrom(charge.charged_amount ?? charge.amount, charge.currency)
      return Option.isSome(amount) ? { _tag: "succeeded", amount: amount.value } : { _tag: "unrecognised" }
    }
    case "pending":
    case "processing": {
      const amount = moneyFrom(charge.amount, charge.currency)
      if (Option.isNone(amount)) {
        return { _tag: "unrecognised" }
      }
      return { _tag: "pending", amount: amount.value, nextAction: nextActionSignalOf(charge) }
    }
    case "requires_pin":
    case "requires_otp": {
      const amount = moneyFrom(charge.amount, charge.currency)
      if (Option.isNone(amount)) {
        return { _tag: "unrecognised" }
      }
      return { _tag: "pending", amount: amount.value, nextAction: { _tag: "display_otp", message: messageOf(charge) } }
    }
    case "requires_validation": {
      const amount = moneyFrom(charge.amount, charge.currency)
      if (Option.isNone(amount)) {
        return { _tag: "unrecognised" }
      }
      return {
        _tag: "pending",
        amount: amount.value,
        nextAction: { _tag: "await_mobile_confirmation", message: messageOf(charge) }
      }
    }
    case "failed": {
      const rawCode = textOr(charge.processor_response, charge.status)
      return {
        _tag: "declined",
        declineCode: declineCodeOf(rawCode),
        rawCode,
        rawMessage: textOr(charge.processor_response, textOr(fallbackMessage, "Declined"))
      }
    }
    case "cancelled":
    case "canceled":
    case "voided":
      return { _tag: "canceled" }
    default:
      return { _tag: "unrecognised" }
  }
}

export const syncStatusOf = (reading: ChargeReading, rawStatus: string): Option.Option<ConnectorSyncStatus> => {
  switch (reading._tag) {
    case "succeeded":
      return Option.some({ _tag: "captured", amount: reading.amount, rawStatus })
    case "pending":
      return Option.some(
        reading.nextAction === null
          ? { _tag: "pending", rawStatus }
          : { _tag: "requires_action", nextAction: reading.nextAction, rawStatus }
      )
    case "declined":
      return Option.some({
        _tag: "declined",
        declineCode: reading.declineCode,
        rawCode: reading.rawCode,
        rawMessage: reading.rawMessage
      })
    case "canceled":
      return Option.some({ _tag: "canceled", rawStatus })
    case "unrecognised":
      return Option.none()
    default:
      return unreachable(reading)
  }
}

/**
 * Refund statuses span one terminal family (`completed-momo`,
 * `completed-preauth`, ...) and one in-flight family (`pending-mpgs`,
 * `processing`, ...). An unknown status stays `None` so the caller reports an
 * unexpected response instead of settling a refund on a guess.
 */
export const refundStateOf = (rawStatus: string): Option.Option<RefundState> => {
  switch (rawStatus.toLowerCase()) {
    case "completed":
    case "completed-bank-transfer":
    case "completed-momo":
    case "completed-mpgs":
    case "completed-offline":
    case "completed-preauth":
      return Option.some("succeeded")
    case "pending":
    case "pending-bank-transfer":
    case "pending-momo":
    case "pending-mpgs":
    case "processing":
    case "initiated":
    case "queued":
      return Option.some("pending")
    case "failed":
    case "declined":
    case "cancelled":
    case "canceled":
    case "reversed":
      return Option.some("failed")
    default:
      return Option.none()
  }
}
