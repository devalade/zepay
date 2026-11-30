import { expect, it } from "@effect/vitest"
import { Context, Effect, Option, Schema } from "effect"
import { HttpApi } from "effect/http-api"
import { banditSettings, decodeRoutingConfig } from "@zepay/core"
import { openApiDocument, RoutingConfig } from "@zepay/api-spec"
import { declaredEndpoints, operationFor, routeOf, statusOfErrorCase } from "./support.ts"

const primary = "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"

const validConfig = {
  maxAttempts: 3,
  optimize: "balanced"
}

const decodeStrictly = Schema.decodeUnknownOption(RoutingConfig, { onExcessProperty: "error" })

const hostileConfigs: ReadonlyArray<{ readonly name: string; readonly config: unknown }> = [
  { name: "a zero attempt budget", config: { ...validConfig, maxAttempts: 0 } },
  { name: "a negative attempt budget", config: { ...validConfig, maxAttempts: -1 } },
  { name: "an unknown optimization", config: { ...validConfig, optimize: "cheapest" } },
  {
    name: "a retired routing rule",
    config: { ...validConfig, rules: [{ id: "ngn", when: {}, accounts: [primary] }] }
  },
  {
    name: "a retired fixed split",
    config: { ...validConfig, split: { weights: [{ connectorAccountId: primary, weight: 70 }] } }
  },
  {
    name: "a retired learning setting",
    config: { ...validConfig, bandit: { explorationFloor: 0.05, decay: 0.999 } }
  },
  { name: "an unknown field", config: { ...validConfig, extra: true } }
]

it("rejects every hostile routing config at the wire", () => {
  for (const { name, config } of hostileConfigs) {
    expect(Option.isNone(decodeStrictly(config)), name).toBe(true)
  }
})

it("round-trips an accepted routing config through its JSON form", () => {
  const wire = Schema.decodeUnknownSync(RoutingConfig, { onExcessProperty: "error" })(validConfig)
  const document = Schema.encodeSync(RoutingConfig)(wire)

  expect(document).toEqual(validConfig)
})

it.effect("hands an accepted wire config to the core engine with no translation", () =>
  Effect.gen(function* () {
    const wire = Schema.decodeUnknownSync(RoutingConfig, { onExcessProperty: "error" })(validConfig)
    const document = Schema.encodeSync(RoutingConfig)(wire)
    const engine = yield* decodeRoutingConfig(document)

    expect(engine.optimize).toBe("balanced")
    expect(engine.maxAttempts).toBe(3)
    expect(engine.breaker).toEqual({
      failureThreshold: 5,
      windowMs: 30_000,
      cooldownMs: 30_000
    })
  })
)

it("keeps learning settings out of the merchant surface", () => {
  const body = JSON.stringify(operationFor(openApiDocument(), "/v1/routing", "PUT")?.requestBody)

  expect(body).not.toContain("explorationFloor")
  expect(body).not.toContain("decay")
  expect(body).not.toContain("rules")
  expect(body).not.toContain("split")
  expect(banditSettings.explorationFloor).toBe(0.05)
})

it.effect("accepts the edge of every range that the engine accepts", () =>
  Effect.gen(function* () {
    const boundary = { maxAttempts: 1, optimize: "approval" }
    const wire = Schema.decodeUnknownSync(RoutingConfig, { onExcessProperty: "error" })(boundary)
    const engine = yield* decodeRoutingConfig(Schema.encodeSync(RoutingConfig)(wire))

    expect(engine.maxAttempts).toBe(1)
    expect(engine.optimize).toBe("approval")
  })
)

it("answers a rejected routing body with the declared ValidationFailed error", () => {
  const doc = openApiDocument()

  expect(statusOfErrorCase(doc, "ValidationFailedError")).toBe(422)

  const put = operationFor(doc, "/v1/routing", "PUT")

  expect(put).toBeDefined()
  if (put === undefined) {
    return
  }
  const responses = Object.values(put.responses).map((response) => JSON.stringify(response))

  expect(responses.some((response) => response.includes("ValidationFailedError"))).toBe(true)
})

it("makes the routing PUT refuse keys the config does not model", () => {
  const put = declaredEndpoints().find(({ endpoint }) => routeOf(endpoint) === "PUT /v1/routing")

  expect(put).toBeDefined()
  if (put === undefined) {
    return
  }
  const options = Context.getOption(put.endpoint.annotations, HttpApi.PayloadParseOptions)

  expect(Option.getOrUndefined(options)).toEqual({ onExcessProperty: "error" })
})
