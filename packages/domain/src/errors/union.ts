import { Schema } from "effect"
import { ConnectorError } from "./connector.ts"
import { PaymentError } from "./payment.ts"
import { SellingError } from "./selling.ts"
import { SubscriptionError } from "./subscription.ts"

export const DomainError = Schema.Union([
  ConnectorError,
  PaymentError,
  SellingError,
  SubscriptionError
])

export type DomainError = typeof DomainError.Type

export type DomainErrorTag = DomainError["_tag"]
