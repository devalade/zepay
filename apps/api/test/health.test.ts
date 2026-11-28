import { exports } from "cloudflare:workers"
import { describe, expect, it } from "vitest"

describe("GET /health", () => {
  it("reports the service as healthy", async () => {
    const response = await exports.default.fetch("https://api.zepay.test/health")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, version: "0.0.0" })
  })
})
