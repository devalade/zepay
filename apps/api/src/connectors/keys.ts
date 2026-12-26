import { Effect, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import type { ConnectorShape } from "@zepay/connectors"
import type { ConnectorError } from "@zepay/domain"

/**
 * Asks the provider whether it accepts the keys. Answers false when the
 * provider offers no way to ask; refused keys fail with `ConnectorAuthFailed`.
 */
export const verifyKeys = (connector: ConnectorShape): Effect.Effect<boolean, ConnectorError> =>
  Option.match(connector.checkKeys, {
    onNone: () => Effect.succeed(false),
    onSome: (check) => check.pipe(Effect.as(true), Effect.provide(FetchHttpClient.layer))
  })
