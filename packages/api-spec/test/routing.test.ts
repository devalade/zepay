import { expect, it } from "@effect/vitest"
import { Context, Effect, Option, Schema } from "effect"
import { HttpApi } from "effect/http-api"
import { decodeRoutingConfig } from "@zepay/core"
import { openApiDocument, RoutingConfig } from "@zepay/api-spec"
import { declaredEndpoints, operationFor, routeOf, statusOfErrorCase } from "./support.ts"

const primary = "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"
const secondary = "ca_01ARZ3NDEKTSV4RRFFQ69G5FAW"

const validRule = {
  id: "ngn-mobile-money",
  when: {
    currency: "NGN",
    method: "mobile_money",
    country: "NG",
    amount: { minMinor: "1000", maxMinor: "500000" }
  },
  accounts: [primary]
}

const validConfig = {
  rules: [validRule],
  split: {
    weights: [
      { connectorAccountId: primary, weight: 70 },
      { connectorAccountId: secondary, weight: 30 }
    ]
  },
  bandit: { explorationFloor: 0.05, decay: 0.999 },
  maxAttempts: 3
}

const decodeStrictly = Schema.decodeUnknownOption(RoutingConfig, { onExcessProperty: "error" })

const hostileConfigs: ReadonlyArray<{ readonly name: string; readonly config: unknown }> = [
  {
    name: "a zero split weight",
    config: { ...validConfig, split: { weights: [{ connectorAccountId: primary, weight: 0 }] } }
  },
  {
    name: "a negative split weight",
    config: { ...validConfig, split: { weights: [{ connectorAccountId: primary, weight: -5 }] } }
  },
  {
    name: "an exploration floor above one",
    config: { ...validConfig, bandit: { ...validConfig.bandit, explorationFloor: 1.5 } }
  },
  {
    name: "a negative exploration floor",
    config: { ...validConfig, bandit: { ...validConfig.bandit, explorationFloor: -0.1 } }
  },
  {
    name: "a decay above one",
    config: { ...validConfig, bandit: { ...validConfig.bandit, decay: 1.5 } }
  },
  {
    name: "a zero decay",
    config: { ...validConfig, bandit: { ...validConfig.bandit, decay: 0 } }
  },
  { name: "a zero attempt budget", config: { ...validConfig, maxAttempts: 0 } },
  { name: "a negative attempt budget", config: { ...validConfig, maxAttempts: -1 } },
  {
    name: "a three letter country",
    config: { ...validConfig, rules: [{ ...validRule, when: { country: "ZZZ" } }] }
  },
  {
    name: "a lowercase country",
    config: { ...validConfig, rules: [{ ...validRule, when: { country: "ng" } }] }
  },
  { name: "an empty rule id", config: { ...validConfig, rules: [{ ...validRule, id: "" }] } },
  { name: "an empty account list", config: { ...validConfig, rules: [{ ...validRule, accounts: [] }] } },
  {
    name: "a retired rule switch",
    config: { ...validConfig, rules: [{ ...validRule, enabled: true }] }
  },
  {
    name: "a retired bandit switch",
    config: { ...validConfig, bandit: { ...validConfig.bandit, enabled: true } }
  }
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

    expect(engine.rules[0]?.when.amount?.minMinor).toBe(1000n)
    expect(engine.rules[0]?.when.amount?.maxMinor).toBe(500_000n)
    expect(engine.split?.weights.map((entry) => entry.weight)).toEqual([70, 30])
    expect(engine.bandit.explorationFloor).toBe(0.05)
    expect(engine.maxAttempts).toBe(3)
  })
)

it.effect("accepts the edge of every range that the engine accepts", () =>
  Effect.gen(function* () {
    const boundary = {
      rules: [],
      bandit: { explorationFloor: 1, decay: 1 },
      maxAttempts: 1
    }
    const wire = Schema.decodeUnknownSync(RoutingConfig, { onExcessProperty: "error" })(boundary)
    const engine = yield* decodeRoutingConfig(Schema.encodeSync(RoutingConfig)(wire))

    expect(engine.rules).toEqual([])
    expect(engine.split).toBeUndefined()
    expect(engine.bandit.explorationFloor).toBe(1)
    expect(engine.bandit.decay).toBe(1)
    expect(engine.maxAttempts).toBe(1)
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

it("documents the country constraint on the routing payload", () => {
  const body = JSON.stringify(operationFor(openApiDocument(), "/v1/routing", "PUT")?.requestBody)

  expect(body).toContain('"pattern":"^[A-Z]{2}$"')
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
