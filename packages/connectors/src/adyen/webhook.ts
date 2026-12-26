import { Option, Schema } from "effect"
import type { RefundState } from "@zepay/domain"
import { ConnectorDeclined, CurrencyCode, makeMoney, Timestamp } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { fromHex, sha256, utf8 } from "../simulator/hmac.ts"
import { connectorReference } from "../primitives.ts"
import type { ConnectorSyncStatus, DisputeWebhookEvent, RefundSyncStatus, WebhookEvent } from "../protocol.ts"
import { declineCodeOf } from "./declines.ts"

const Success = Schema.Union([Schema.Literals(["true", "false"]), Schema.Boolean])

const AdditionalData = Schema.Struct({
  hmacSignature: Schema.optionalKey(Schema.String),
  chargebackReasonCode: Schema.optionalKey(Schema.String),
  disputeCategory: Schema.optionalKey(Schema.String)
})

export const AdyenNotificationItem = Schema.Struct({
  pspReference: Schema.String,
  originalReference: Schema.optionalKey(Schema.String),
  merchantAccountCode: Schema.String,
  merchantReference: Schema.String,
  amount: Schema.Struct({ currency: CurrencyCode, value: Schema.Int }),
  eventCode: Schema.String,
  eventDate: Schema.String,
  success: Success,
  reason: Schema.optionalKey(Schema.String),
  paymentMethod: Schema.optionalKey(Schema.String),
  additionalData: Schema.optionalKey(AdditionalData)
})

export type AdyenNotificationItem = typeof AdyenNotificationItem.Type

export const AdyenNotification = Schema.Struct({
  live: Schema.optionalKey(Success),
  notificationItems: Schema.Array(Schema.Struct({ NotificationRequestItem: AdyenNotificationItem }))
})

export type AdyenNotification = typeof AdyenNotification.Type

export const decodeAdyenNotification = (rawBody: string): Option.Option<AdyenNotification> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(AdyenNotification))(rawBody)

const AdyenBatch = Schema.Struct({
  live: Schema.optionalKey(Schema.Union([Schema.String, Schema.Boolean])),
  notificationItems: Schema.Array(Schema.Unknown)
})

/**
 * Adyen sends a `notificationItems` array and its adapter normalizes exactly one
 * item, so a batch is split into single-item payloads first. Everything else is
 * already one payload.
 */
export const adyenWebhookPayloads = (rawBody: string): ReadonlyArray<string> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(AdyenBatch))(rawBody)
  if (Option.isNone(decoded) || decoded.value.notificationItems.length <= 1) {
    return [rawBody]
  }
  return decoded.value.notificationItems.map((item: unknown) =>
    JSON.stringify(
      decoded.value.live === undefined
        ? { notificationItems: [item] }
        : { live: decoded.value.live, notificationItems: [item] }
    )
  )
}

const successText = (success: string | boolean): string =>
  typeof success === "string" ? success : String(success)

const successOf = (item: AdyenNotificationItem): boolean => successText(item.success) === "true"

const nonEmpty = (value: string | undefined): string => (value === undefined ? "" : value)

/**
 * Adyen signs these eight values joined with `:`, verbatim, with an empty
 * string for a missing field. Nothing is escaped.
 */
export const signingStringOf = (item: AdyenNotificationItem): string =>
  [
    item.pspReference,
    nonEmpty(item.originalReference),
    item.merchantAccountCode,
    item.merchantReference,
    String(item.amount.value),
    item.amount.currency,
    item.eventCode,
    successText(item.success)
  ].join(":")

const blockSize = 64
const digestSize = 32

const hmacSha256WithKey = (key: Uint8Array, message: string): Uint8Array<ArrayBuffer> => {
  const block = new Uint8Array(new ArrayBuffer(blockSize))
  block.set(key.length > blockSize ? sha256(key) : key)
  const body = utf8(message)
  const inner = new Uint8Array(new ArrayBuffer(blockSize + body.length))
  const outer = new Uint8Array(new ArrayBuffer(blockSize + digestSize))
  for (let index = 0; index < blockSize; index += 1) {
    inner[index] = (block[index] ?? 0) ^ 0x36
    outer[index] = (block[index] ?? 0) ^ 0x5c
  }
  inner.set(body, blockSize)
  outer.set(sha256(inner), blockSize)
  return sha256(outer)
}

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

export const toBase64 = (bytes: Uint8Array): string => {
  let encoded = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    encoded += base64Alphabet.charAt(first >>> 2)
    encoded += base64Alphabet.charAt(((first & 0x03) << 4) | ((second ?? 0) >>> 4))
    encoded += second === undefined ? "=" : base64Alphabet.charAt(((second & 0x0f) << 2) | ((third ?? 0) >>> 6))
    encoded += third === undefined ? "=" : base64Alphabet.charAt(third & 0x3f)
  }
  return encoded
}

const constantTimeEqualText = (left: string, right: string): boolean => {
  if (left.length !== right.length) {
    return false
  }
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

/**
 * The Customer Area shows the HMAC key as hex; Adyen signs with its decoded
 * bytes, so the hex string is never used as the key directly.
 */
export const signAdyenNotificationItem = (
  hmacKey: string,
  item: AdyenNotificationItem
): Option.Option<string> =>
  Option.map(fromHex(hmacKey), (key) => toBase64(hmacSha256WithKey(key, signingStringOf(item))))

export const verifyAdyenNotification = (hmacKey: string, notification: AdyenNotification): boolean =>
  notification.notificationItems.length > 0 &&
  notification.notificationItems.every(({ NotificationRequestItem: item }) => {
    const provided = item.additionalData?.hmacSignature
    if (provided === undefined) {
      return false
    }
    return Option.match(signAdyenNotificationItem(hmacKey, item), {
      onNone: () => false,
      onSome: (expected) => constantTimeEqualText(expected, provided)
    })
  })

const amountOf = (item: AdyenNotificationItem): Money =>
  makeMoney(BigInt(item.amount.value), item.amount.currency)

const declinedStatusOf = (item: AdyenNotificationItem): ConnectorSyncStatus => {
  const reason = item.reason
  return {
    _tag: "declined",
    declineCode: declineCodeOf({
      resultCode: item.eventCode === "AUTHORISATION" ? "Refused" : "Error",
      refusalReason: reason
    }),
    rawCode: reason === undefined || reason.length === 0 ? item.eventCode : reason,
    rawMessage: reason ?? ""
  }
}

const paymentStatusOf = (item: AdyenNotificationItem): Option.Option<ConnectorSyncStatus> => {
  const amount = amountOf(item)
  const succeeded = successOf(item)
  switch (item.eventCode) {
    case "AUTHORISATION":
      return Option.some(
        succeeded ? { _tag: "authorized", amount, rawStatus: item.eventCode } : declinedStatusOf(item)
      )
    case "CAPTURE":
      return Option.some(
        succeeded ? { _tag: "captured", amount, rawStatus: item.eventCode } : declinedStatusOf(item)
      )
    case "CAPTURE_FAILED":
      return Option.some(declinedStatusOf(item))
    case "CANCELLATION":
      return Option.some({ _tag: "canceled", rawStatus: item.eventCode })
    default:
      return Option.none()
  }
}

const refundStateOf = (item: AdyenNotificationItem): RefundState => {
  if (item.eventCode === "REFUND" && successOf(item)) {
    return "succeeded"
  }
  return "failed"
}

const refundStatusOf = (item: AdyenNotificationItem): RefundSyncStatus => {
  const amount = amountOf(item)
  if (refundStateOf(item) === "succeeded") {
    return { _tag: "succeeded", amount, rawStatus: item.eventCode }
  }
  const reason = item.reason
  return {
    _tag: "failed",
    error: new ConnectorDeclined({
      declineCode: declineCodeOf({ resultCode: "Refused", refusalReason: reason }),
      rawCode: reason === undefined || reason.length === 0 ? item.eventCode : reason,
      rawMessage: reason ?? ""
    }),
    rawStatus: item.eventCode
  }
}

export interface AdyenParsedNotification {
  readonly event: WebhookEvent
  readonly refundStatus: Option.Option<RefundSyncStatus>
}

const refundEventOf = (item: AdyenNotificationItem): Option.Option<AdyenParsedNotification> =>
  Option.gen(function*() {
    const occurredAt = yield* Schema.decodeUnknownOption(Timestamp)(item.eventDate)
    const paymentReference = yield* Option.fromUndefinedOr(item.originalReference)
    if (paymentReference.length === 0) {
      return yield* Option.none()
    }
    const event: WebhookEvent = {
      _tag: "refund",
      eventId: `${item.pspReference}:${item.eventCode}`,
      occurredAt,
      rawType: item.eventCode,
      reference: connectorReference(item.pspReference),
      paymentReference: connectorReference(paymentReference),
      status: refundStateOf(item),
      amount: amountOf(item)
    }
    return { event, refundStatus: Option.some(refundStatusOf(item)) }
  })

const paymentEventOf = (item: AdyenNotificationItem): Option.Option<AdyenParsedNotification> =>
  Option.gen(function*() {
    const status = yield* paymentStatusOf(item)
    const occurredAt = yield* Schema.decodeUnknownOption(Timestamp)(item.eventDate)
    const event: WebhookEvent = {
      _tag: "payment",
      eventId: `${item.pspReference}:${item.eventCode}`,
      occurredAt,
      rawType: item.eventCode,
      reference: connectorReference(item.pspReference),
      status
    }
    return { event, refundStatus: Option.none() }
  })

// Visa keeps its fraud reasons under 10. The other networks are read from the
// category or the reason's own words.
const isFraudDispute = ({ additionalData, eventCode, reason }: AdyenNotificationItem): boolean =>
  eventCode === "NOTIFICATION_OF_FRAUD" ||
  (additionalData?.chargebackReasonCode?.startsWith("10.") ?? false) ||
  /fraud/iu.test(`${additionalData?.disputeCategory ?? ""} ${reason ?? ""}`)

/** Adyen names the payment on every one of these only when the account asks for it. */
const disputeEventOf = (
  item: AdyenNotificationItem,
  status: DisputeWebhookEvent["status"]
): Option.Option<AdyenParsedNotification> =>
  Option.gen(function*() {
    const occurredAt = yield* Schema.decodeUnknownOption(Timestamp)(item.eventDate)
    const payment = yield* Option.fromUndefinedOr(item.originalReference)
    if (payment.length === 0) {
      return yield* Option.none()
    }
    const event: WebhookEvent = {
      _tag: "dispute",
      eventId: `${item.pspReference}:${item.eventCode}`,
      occurredAt,
      rawType: item.eventCode,
      paymentReference: connectorReference(payment),
      status,
      fraud: isFraudDispute(item)
    }
    return { event, refundStatus: Option.none() }
  })

/**
 * Adyen batches notifications. `WebhookEvent` carries one event, so an item
 * the adapter cannot name, or a batch with anything other than one item,
 * yields `None` and the caller answers `ConnectorUnexpectedResponse`.
 */
export const parsedNotificationOf = (
  notification: AdyenNotification
): Option.Option<AdyenParsedNotification> => {
  const items = notification.notificationItems
  if (items.length !== 1) {
    return Option.none()
  }
  const entry = items[0]
  if (entry === undefined) {
    return Option.none()
  }
  const item = entry.NotificationRequestItem
  switch (item.eventCode) {
    case "AUTHORISATION":
    case "CAPTURE":
    case "CAPTURE_FAILED":
    case "CANCELLATION":
      return paymentEventOf(item)
    case "REFUND":
    case "REFUND_FAILED":
    case "REFUNDED_REVERSED":
      return refundEventOf(item)
    case "NOTIFICATION_OF_FRAUD":
    case "NOTIFICATION_OF_CHARGEBACK":
    case "CHARGEBACK":
      return disputeEventOf(item, "open")
    case "CHARGEBACK_REVERSED":
    case "PREARBITRATION_WON":
      return disputeEventOf(item, "won")
    case "SECOND_CHARGEBACK":
    case "PREARBITRATION_LOST":
      return disputeEventOf(item, "lost")
    default:
      return Option.none()
  }
}
