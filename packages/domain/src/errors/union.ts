import { Schema } from "effect"
import { ConnectorError } from "./connector.ts"
import { EmailError } from "./email.ts"
import { PaymentError } from "./payment.ts"
import { PayoutError } from "./payout.ts"
import { ReconciliationError } from "./reconciliation.ts"
import { SellingError } from "./selling.ts"
import { SubscriptionError } from "./subscription.ts"
import { WebhookError } from "./webhook.ts"

export const DomainError = Schema.Union([
  ConnectorError,
  PaymentError,
  PayoutError,
  SellingError,
  SubscriptionError,
  EmailError,
  ReconciliationError,
  WebhookError
])

export type DomainError = typeof DomainError.Type

export type DomainErrorTag = DomainError["_tag"]
