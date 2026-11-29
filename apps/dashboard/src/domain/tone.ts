import type { AttemptResult, PaymentState, RefundState } from "@zepay/domain"
import type { ConnectorAccountStatus, WebhookDeliveryStatus } from "@zepay/api-spec"

export type Tone = "ok" | "danger" | "warn" | "neutral"

export const paymentTone: Record<PaymentState, Tone> = {
  requires_payment_method: "warn",
  requires_confirmation: "warn",
  processing: "neutral",
  requires_action: "warn",
  requires_capture: "neutral",
  partially_captured: "neutral",
  succeeded: "ok",
  failed: "danger",
  canceled: "danger"
}

export const attemptTone: Record<AttemptResult, Tone> = {
  pending: "neutral",
  authorized: "ok",
  captured: "ok",
  declined: "danger",
  failed: "danger",
  canceled: "danger"
}

export const refundTone: Record<RefundState, Tone> = {
  pending: "warn",
  succeeded: "ok",
  failed: "danger"
}

export const connectorTone: Record<ConnectorAccountStatus, Tone> = {
  enabled: "ok",
  disabled: "neutral"
}

export const deliveryTone: Record<WebhookDeliveryStatus, Tone> = {
  pending: "warn",
  succeeded: "ok",
  failed: "danger"
}
