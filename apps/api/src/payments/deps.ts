import type { Effect } from "effect"
import type { Option } from "effect"
import type { ApiKeyMode } from "@zepay/api-spec"
import type { Money, NetworkToken, ValidationFailed } from "@zepay/domain"
import type { IdGeneratorShape } from "@zepay/domain"
import type { ConnectorShape, FraudProviderShape } from "@zepay/connectors"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import type { Report } from "../telemetry/send.ts"
import type { PaymentStore } from "./store.ts"
import type { RouterStatsStub } from "./protocol.ts"

export interface NetworkCryptogram {
  readonly cryptogram: string
  readonly eci: string
}

export interface PaymentDeps {
  readonly db: D1Database
  readonly store: PaymentStore
  readonly metrics: AnalyticsEngineDataset
  readonly routerStats: (merchantId: string) => RouterStatsStub
  readonly ids: IdGeneratorShape
  readonly vaultKey: string
  readonly connectorFor: (row: ConnectorAccountRow) => Effect.Effect<ConnectorShape, ValidationFailed>
  readonly networkTokenFor: (
    merchantId: string,
    token: string
  ) => Effect.Effect<Option.Option<NetworkToken>>
  readonly networkTokenCryptogram: (
    merchantId: string,
    token: string,
    amount: Money
  ) => Effect.Effect<Option.Option<NetworkCryptogram>>
  /** The same code for the same card, however often it is typed. */
  readonly cardFingerprint: (merchantId: string, token: string) => Effect.Effect<Option.Option<string>>
  readonly provisionNetworkToken: (merchantId: string, token: string) => Effect.Effect<void>
  readonly fraudProviderOf: (mode: ApiKeyMode) => FraudProviderShape | undefined
  readonly webhooksOut: Queue
  readonly report: Report
}
