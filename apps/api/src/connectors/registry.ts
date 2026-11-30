import { Effect } from "effect"
import type { ConnectorName } from "@zepay/api-spec"
import { ValidationFailed } from "@zepay/domain"
import { decodeConfig, definitionOf } from "@zepay/connectors"
import type { ConnectorCapabilities, ConnectorShape } from "@zepay/connectors"

export const connectorOf = Effect.fn("connectorOf")(function* (
  kind: ConnectorName,
  credentials: Readonly<Record<string, string>>
): Effect.fn.Return<ConnectorShape, ValidationFailed> {
  const definition = definitionOf(kind)
  if (definition === undefined) {
    return yield* new ValidationFailed({
      issues: [{ path: ["connector"], message: `unknown connector ${kind}` }]
    })
  }
  yield* decodeConfig(definition.credentials, credentials)
  return yield* definition.make(credentials)
})

export const capabilitiesOf = Effect.fn("capabilitiesOf")(function* (
  kind: ConnectorName,
  credentials: Readonly<Record<string, string>>
): Effect.fn.Return<ConnectorCapabilities, ValidationFailed> {
  const connector = yield* connectorOf(kind, credentials)
  return connector.capabilities
})
