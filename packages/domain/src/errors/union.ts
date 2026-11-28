import { Schema } from "effect"
import { ConnectorError } from "./connector.ts"
import { PaymentError } from "./payment.ts"

export const DomainError = Schema.Union([ConnectorError, PaymentError])

export type DomainError = typeof DomainError.Type

export type DomainErrorTag = DomainError["_tag"]
