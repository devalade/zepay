import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { InternalError, ZepayApi, toInternalError } from "@zepay/api-spec"
import { Schema } from "effect"
import type { HealthResponse } from "@zepay/api-spec"
import { traceId } from "./trace.ts"

const VERSION = "0.0.0"

export const SystemLive = HttpApiBuilder.group(ZepayApi, "system", (handlers) =>
  handlers.handle("health", () =>
    Effect.succeed({ ok: true, version: VERSION } satisfies HealthResponse)
  )
)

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
