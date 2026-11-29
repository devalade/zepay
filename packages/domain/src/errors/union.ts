import { Schema } from "effect"
import { ConnectorError } from "./connector.ts"
import { PaymentError } from "./payment.ts"
import { SellingError } from "./selling.ts"

export const DomainError = Schema.Union([ConnectorError, PaymentError, SellingError])

export type DomainError = typeof DomainError.Type

export type DomainErrorTag = DomainError["_tag"]
