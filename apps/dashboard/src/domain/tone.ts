import type {
  AttemptResult,
  PaymentState,
  PayoutAttemptResult,
  PayoutState,
  RefundState,
  SubscriptionState
} from "@zepay/domain"
import type { ConnectorAccountStatus, WebhookDeliveryStatus } from "@zepay/api-spec"

export type Tone = "ok" | "danger" | "warn" | "neutral"

export const paymentTone: Record<PaymentState, Tone> = {
  requires_payment_method: "neutral",
  requires_confirmation: "neutral",
  processing: "warn",
  requires_action: "warn",
  requires_capture: "warn",
  partially_captured: "ok",
  recovering: "warn",
  succeeded: "ok",
  failed: "danger",
  canceled: "neutral"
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

export const payoutTone: Record<PayoutState, Tone> = {
  pending: "neutral",
  processing: "warn",
  succeeded: "ok",
  failed: "danger"
}

export const payoutAttemptTone: Record<PayoutAttemptResult, Tone> = {
  accepted: "warn",
  succeeded: "ok",
  failed: "danger",
  rejected: "danger"
}

export const subscriptionTone: Record<SubscriptionState, Tone> = {
  incomplete: "neutral",
  active: "ok",
  past_due: "warn",
  canceling: "warn",
  ended: "neutral"
}

export const connectorTone: Record<ConnectorAccountStatus, Tone> = {
  enabled: "ok",
  disabled: "neutral"
}

export const deliveryTone: Record<WebhookDeliveryStatus, Tone> = {
  pending: "warn",
  succeeded: "ok",
  failing: "warn",
  failed: "danger"
}
