import { Schema } from "effect"
import { ConnectorError } from "../errors/connector.ts"
import { ProviderFee } from "../fees.ts"
import { AttemptId, ConnectorAccountId, PaymentId } from "../ids.ts"
import { Timestamp } from "../time.ts"
import { NextAction } from "./next-action.ts"
import { RoutingDecision } from "./routing.ts"
import { AttemptResult } from "./states.ts"

export const PaymentAttempt = Schema.Struct({
  id: AttemptId,
  intentId: PaymentId,
  connectorAccountId: ConnectorAccountId,
  result: AttemptResult,
  routingDecision: Schema.optionalKey(RoutingDecision),
  nextAction: Schema.optionalKey(NextAction),
  error: Schema.optionalKey(ConnectorError),
  fee: Schema.optionalKey(ProviderFee),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type PaymentAttempt = typeof PaymentAttempt.Type
