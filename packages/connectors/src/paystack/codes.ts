import { Option } from "effect"
import { ConnectorDeclined } from "@zepay/domain"
import type { DeclineCode, Money, NextAction, RefundState } from "@zepay/domain"
import type { ConnectorSyncStatus } from "../protocol.ts"
import { toMoney } from "./money.ts"

/**
 * Paystack names the same outcome in `gateway_response_code` (a snake_case ISO
 * 8583 class, e.g. `insufficient_funds`) and in `gateway_response` (a human
 * sentence, e.g. `Insufficient Funds`). Both are folded to a bare alphanumeric
 * key so one table serves the two, and a provider wording nobody anticipated
 * still lands on `generic_decline` instead of escaping as `unknown`.
 */
const exactRows: ReadonlyArray<readonly [string, DeclineCode]> = [
  ["declined", "generic_decline"],
  ["decline", "generic_decline"],
  ["invalidtransaction", "generic_decline"],
  ["invalidamount", "generic_decline"],
  ["refertocardissuer", "generic_decline"],
  ["refertocardissuerspecial", "generic_decline"],
  ["pickupcard", "generic_decline"],
  ["insufficientfunds", "insufficient_funds"],
  ["notsufficientfunds", "insufficient_funds"],
  ["invalidcard", "card_not_supported"],
  ["invalidcardnumber", "card_not_supported"],
  ["cardnotsupported", "card_not_supported"],
  ["expiredcard", "expired_card"],
  ["invalidcvc", "incorrect_cvc"],
  ["incorrectcvc", "incorrect_cvc"],
  ["invalidcvv", "incorrect_cvc"],
  ["incorrectcvv", "incorrect_cvc"],
  ["donothonor", "do_not_honor"],
  ["donothonour", "do_not_honor"],
  ["restrictedcard", "do_not_honor"],
  ["notpermitted", "do_not_honor"],
  ["transactionnotpermitted", "do_not_honor"],
  ["transactionlimitexceeded", "limit_exceeded"],
  ["exceedswithdrawalamountlimit", "limit_exceeded"],
  ["limitexceeded", "limit_exceeded"],
  ["currencynotsupported", "currency_not_supported"],
  ["authenticationrequired", "authentication_required"],
  ["3dsauthenticationrequired", "authentication_required"],
  ["lostcard", "lost_or_stolen"],
  ["stolencard", "lost_or_stolen"],
  ["fraudulent", "fraud_suspected"],
  ["timeout", "processing_error"],
  ["processingerror", "processing_error"],
  ["systemerror", "processing_error"],
  ["issuerunavailable", "processing_error"]
]

const fragmentRows: ReadonlyArray<readonly [string, DeclineCode]> = [
  ["fraud", "fraud_suspected"],
  ["stolen", "lost_or_stolen"],
  ["lostcard", "lost_or_stolen"],
  ["insufficientfund", "insufficient_funds"],
  ["donothon", "do_not_honor"]
]

const keyOf = (raw: string): string => raw.toLowerCase().replaceAll(/[^a-z0-9]/g, "")

const defaultDeclineCode: DeclineCode = "generic_decline"

export const declineCodeOf = (raw: string): DeclineCode => {
  const key = keyOf(raw)
  const exact = exactRows.find((row) => row[0] === key)
  if (exact !== undefined) {
    return exact[1]
  }
  const fragment = fragmentRows.find((row) => key.includes(row[0]))
  return fragment === undefined ? defaultDeclineCode : fragment[1]
}

export const declinedFrom = (rawCode: string, rawMessage: string): ConnectorDeclined =>
  new ConnectorDeclined({
    declineCode: declineCodeOf(rawCode),
    rawCode,
    rawMessage: rawMessage.length > 0 ? rawMessage : rawCode
  })

const otpMessage = "Enter the one-time code Paystack sent to complete this charge"
const mobileMoneyMessage = "Confirm the charge on your phone to complete this payment"
const pendingMessage = "Paystack has not completed this charge yet; confirm its status with sync"

/**
 * `NextAction` has three shapes, Paystack has eight charge statuses that wait on
 * the customer. Each one picks the closest shape and keeps the provider's own
 * wording, so the customer is told what Paystack asked for.
 */
export const nextActionOf = (
  status: string,
  displayText: string | undefined,
  url: string | undefined,
  returnUrl: string | undefined
): Option.Option<NextAction> => {
  switch (status) {
    case "send_otp":
    case "send_pin":
    case "send_birthday":
    case "send_address":
      return Option.some<NextAction>({ _tag: "display_otp", message: displayText ?? otpMessage })
    case "send_phone":
    case "pay_offline":
      return Option.some<NextAction>({ _tag: "await_mobile_confirmation", message: displayText ?? mobileMoneyMessage })
    case "pending":
    case "ongoing":
    case "processing":
    case "queued":
      return Option.some<NextAction>({ _tag: "await_mobile_confirmation", message: displayText ?? pendingMessage })
    case "open_url":
      return Option.map(Option.fromNullishOr(url), (target): NextAction => {
        if (returnUrl === undefined) {
          return { _tag: "redirect_to_url", url: target }
        }
        return { _tag: "redirect_to_url", url: target, returnUrl }
      })
    default:
      return Option.none()
  }
}

export interface SyncDetails {
  readonly amount: number | undefined
  readonly currency: string | undefined
  readonly gatewayResponse: string | undefined
  readonly gatewayResponseCode: string | undefined
  readonly message: string | undefined
  readonly displayText: string | undefined
  readonly url: string | undefined
}

const failureCodeOf = (details: SyncDetails): string =>
  details.gatewayResponseCode ?? details.gatewayResponse ?? details.message ?? "unknown"

const failureMessageOf = (details: SyncDetails): string =>
  details.message ?? details.gatewayResponse ?? failureCodeOf(details)

const moneyOf = (details: SyncDetails): Option.Option<Money> =>
  details.amount === undefined || details.currency === undefined
    ? Option.none()
    : toMoney(details.amount, details.currency)

/**
 * A transaction status from `GET /transaction/verify`. `success` means Paystack
 * captured the money (the platform charges are not split into authorize and
 * capture), so it maps to `captured`. A status Paystack adds later returns
 * `None`, and the caller answers `ConnectorUnexpectedResponse` instead of guessing.
 */
export const syncStatusOf = (status: string, details: SyncDetails): Option.Option<ConnectorSyncStatus> => {
  switch (status) {
    case "success":
      return Option.map(moneyOf(details), (amount): ConnectorSyncStatus => ({ _tag: "captured", amount, rawStatus: status }))
    case "failed":
    case "timeout":
      return Option.some<ConnectorSyncStatus>({
        _tag: "declined",
        declineCode: declineCodeOf(failureCodeOf(details)),
        rawCode: failureCodeOf(details),
        rawMessage: failureMessageOf(details)
      })
    case "abandoned":
    case "reversed":
      return Option.some<ConnectorSyncStatus>({ _tag: "canceled", rawStatus: status })
    case "pending":
    case "ongoing":
    case "processing":
    case "queued":
      return Option.some<ConnectorSyncStatus>({ _tag: "pending", rawStatus: status })
    case "send_otp":
    case "send_pin":
    case "send_phone":
    case "send_birthday":
    case "send_address":
    case "pay_offline":
    case "open_url":
      return Option.map(
        nextActionOf(status, details.displayText, details.url, undefined),
        (nextAction): ConnectorSyncStatus => ({ _tag: "requires_action", nextAction, rawStatus: status })
      )
    default:
      return Option.none()
  }
}

export const refundStateOf = (status: string): Option.Option<RefundState> => {
  switch (status) {
    case "pending":
    case "processing":
    case "needs-attention":
      return Option.some<RefundState>("pending")
    case "processed":
      return Option.some<RefundState>("succeeded")
    case "failed":
      return Option.some<RefundState>("failed")
    default:
      return Option.none()
  }
}
