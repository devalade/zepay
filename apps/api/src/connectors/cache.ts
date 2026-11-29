import { Effect } from "effect"
import type { ConnectorShape } from "@zepay/connectors"
import type { ValidationFailed } from "@zepay/domain"
import { connectorOf } from "./registry.ts"
import { openCredentials } from "../sealing.ts"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"

// Built connectors keep per-process state: the simulator holds its PSP world in
// memory and the refund sync adapters keep their status maps. One cache per
// isolate, keyed by account and its update stamp, so a webhook route and a
// durable object share the instance the payment's attempts were made on.
const connectors = new Map<string, ConnectorShape>()

export const connectorForRow = (
  row: ConnectorAccountRow,
  vaultKey: string
): Effect.Effect<ConnectorShape, ValidationFailed> => {
  const cacheKey = `${row.id}:${row.updated_at}`
  const cached = connectors.get(cacheKey)
  if (cached !== undefined) {
    return Effect.succeed(cached)
  }
  return Effect.map(
    Effect.flatMap(openCredentials(vaultKey, row.credentials_sealed), (credentials) =>
      connectorOf(row.connector, credentials)
    ),
    (connector) => {
      connectors.set(cacheKey, connector)
      return connector
    }
  )
}
