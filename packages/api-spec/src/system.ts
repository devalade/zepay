import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { InternalError } from "./errors.ts"

export const HealthResponse = Schema.Struct({
  ok: Schema.Literal(true),
  version: Schema.String
})

export type HealthResponse = typeof HealthResponse.Type

export const HealthEndpoint = HttpApiEndpoint.get("health", "/health", {
  success: HealthResponse,
  error: [InternalError]
})

export const SystemGroup = HttpApiGroup.make("system").add(HealthEndpoint)
