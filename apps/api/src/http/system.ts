import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { InternalError, ZepayApi, toInternalError, toWireError } from "@zepay/api-spec"
import { Schema } from "effect"
import type { HealthResponse } from "@zepay/api-spec"
import { Unauthorized } from "@zepay/domain"
import { traceId } from "./trace.ts"

const VERSION = "0.0.0"

const failValue: (value: unknown) => Effect.Effect<never, unknown> = (value) => Effect.fail(value)

export const SystemLive = HttpApiBuilder.group(ZepayApi, "system", (handlers) =>
  handlers.handle("health", () =>
    Effect.succeed({ ok: true, version: VERSION } satisfies HealthResponse)
  )
)

/**
 * Tokenization needs `VaultDO`, which unit U09 owns. Until it lands the route
 * authenticates a publishable key and answers `Unauthorized` with the fixed
 * body, so no caller ever sees a card number accepted by a stub.
 */
/**
 * Inbound PSP webhooks are unit U10's route. Until it lands, the endpoint
 * answers 500 so a provider retries instead of trusting a false acknowledgement.
 */
export const PspWebhooksLive = HttpApiBuilder.group(ZepayApi, "pspWebhooks", (handlers) =>
  handlers.handle("receive", () =>
    Effect.gen(function* () {
      const requestTraceId = yield* traceId
      return yield* Effect.fail(
        Schema.decodeUnknownSync(InternalError)(toInternalError(requestTraceId))
      )
    })
  )
)

export const TokensLive = HttpApiBuilder.group(ZepayApi, "tokens", (handlers) =>
  handlers.handle("create", () =>
    Effect.gen(function* () {
      const requestTraceId = yield* traceId
      return yield* failValue(toWireError(new Unauthorized(), { traceId: requestTraceId }).body)
    })
  )
)
