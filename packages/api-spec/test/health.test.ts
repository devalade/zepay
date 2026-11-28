import { expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { HealthResponse, ZepayApi } from "@zepay/api-spec"

it("decodes a health response", () => {
  const decoded = Schema.decodeUnknownSync(HealthResponse)({
    ok: true,
    version: "0.0.0"
  })

  expect(decoded.ok).toBe(true)
  expect(decoded.version).toBe("0.0.0")
})

it("declares the health endpoint as GET /health", () => {
  const group = ZepayApi.groups.system
  const endpoint = group.endpoints.health

  expect(endpoint.method).toBe("GET")
  expect(endpoint.path).toBe("/health")
})
