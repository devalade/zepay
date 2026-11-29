import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { ZepayApi } from "@zepay/api-spec"
import type { HealthResponse } from "@zepay/api-spec"

const VERSION = "0.0.0"

export { PspWebhooksLive } from "../webhooks/http.ts"

export const SystemLive = HttpApiBuilder.group(ZepayApi, "system", (handlers) =>
  handlers.handle("health", () =>
    Effect.succeed({ ok: true, version: VERSION } satisfies HealthResponse)
  )
)
