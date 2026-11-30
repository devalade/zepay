import type { Effect } from "effect"
import type { ValidationFailed } from "@zepay/domain"
import type { IdGeneratorShape } from "@zepay/domain"
import type { ConnectorShape, FraudProviderShape } from "@zepay/connectors"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import type { PaymentStore } from "./store.ts"
import type { RouterStatsStub } from "./protocol.ts"

export interface PaymentDeps {
  readonly db: D1Database
  readonly store: PaymentStore
  readonly metrics: AnalyticsEngineDataset
  readonly routerStats: (merchantId: string) => RouterStatsStub
  readonly ids: IdGeneratorShape
  readonly vaultKey: string
  readonly connectorFor: (row: ConnectorAccountRow) => Effect.Effect<ConnectorShape, ValidationFailed>
  readonly fraudProvider: FraudProviderShape
  readonly webhooksOut: Queue
}
