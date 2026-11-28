import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export const HealthResponse = Schema.Struct({
  ok: Schema.Literal(true),
  version: Schema.String
})
export type HealthResponse = typeof HealthResponse.Type

export const HealthEndpoint = HttpApiEndpoint.get("health", "/health", {
  success: HealthResponse
})

export const SystemGroup = HttpApiGroup.make("system").add(HealthEndpoint)

export const ZepayApi = HttpApi.make("Zepay").add(SystemGroup)
