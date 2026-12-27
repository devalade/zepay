import { env } from "cloudflare:workers"
import { afterEach, expect, it, vi } from "vitest"
import { faultRecord, serverReporterOf } from "../src/telemetry/errors.ts"

const logs = "https://logs.example.test/otlp"
const room = "https://chat.example.test/hooks/room"
const watched = { ...env, OTEL_EXPORTER_OTLP_ENDPOINT: logs, ALERT_WEBHOOK_URL: room }
const traceId = "0b0e7a52-6a53-4c39-9a52-0d9a7a5a4f10"

const fail = (message: string, id: string) =>
  serverReporterOf(watched)(async () => [faultRecord({ source: "api", name: "TypeError", message, traceId: id })])

afterEach(() => {
  vi.restoreAllMocks()
})

it("tells the room about a new error once, with its search, and logs every one", async () => {
  const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
  const to = (address: string) => sent.mock.calls.flatMap(([url, init]) => (url === address ? [String(init?.body)] : []))

  fail("x is not a function", traceId)
  fail("x is not a function", traceId)
  fail("<!channel> look at adjoa@example.com", "not an id <!here>")

  await vi.waitFor(() => {
    expect(to(`${logs}/v1/logs`)).toHaveLength(3)
    expect(to(room)).toHaveLength(2)
  })
  const said = to(room).join("\n")
  expect(said).toContain("TypeError in api: x is not a function")
  expect(said).toContain(`trace:${traceId.replaceAll("-", "")}`)
  expect(said).not.toMatch(/<!|adjoa@|not an id/u)
})
