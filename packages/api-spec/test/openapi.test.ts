import { expect, it } from "@effect/vitest"
import { apiErrorCases, openApiDocument, OPENAPI_PATH } from "@zepay/api-spec"
import { declaredEndpoints, operationFor, routeOf, toOpenApiPath } from "./support.ts"

const doc = openApiDocument()

it("documents every declared route", () => {
  for (const { endpoint } of declaredEndpoints()) {
    const path = toOpenApiPath(endpoint.path)

    expect(doc.paths[path]).toBeDefined()
    expect(operationFor(doc, path, endpoint.method)).toBeDefined()
  }
})

it("documents the fixed error schema every endpoint can return", () => {
  for (const tag of Object.keys(apiErrorCases)) {
    expect(doc.components.schemas[`${tag}Error`]).toBeDefined()
  }
  expect(doc.components.schemas.InternalError).toBeDefined()
})

it("declares the merchant, publishable and operator bearer schemes", () => {
  const schemes = doc.components.securitySchemes

  expect(schemes.merchantKey).toEqual({ type: "http", scheme: "Bearer" })
  expect(schemes.publishableKey).toEqual({ type: "http", scheme: "Bearer" })
  expect(schemes.operatorToken).toEqual({ type: "http", scheme: "Bearer" })
  expect(schemes.sessionCookie).toEqual({ type: "apiKey", in: "cookie", name: "zepay_session" })
})

// Two routes answer without a bearer key. The taxonomy is published, and the
// hosted checkout holds a session id that names one payment instead of a key.
const publicRoutes = [
  { path: "/v1/errors", method: "GET" },
  { path: "/v1/public/checkout_sessions/:id", method: "GET" },
  { path: "/v1/public/checkout_sessions/:id/card_tokens", method: "POST" },
  { path: "/v1/public/checkout_sessions/:id/confirm", method: "POST" },
  { path: "/v1/public/products/:id/quote", method: "GET" },
  { path: "/v1/public/products/:id/pay", method: "POST" },
  { path: "/v1/public/subscriptions/:token", method: "GET" },
  { path: "/v1/public/subscriptions/:token/cancel", method: "POST" },
  { path: "/v1/public/subscriptions/:token/renewal", method: "POST" },
  { path: "/v1/auth/email-link", method: "POST" },
  { path: "/v1/auth/sign-out", method: "POST" }
] as const

const isPublic = (path: string, method: string): boolean =>
  publicRoutes.some((route) => route.path === path && route.method === method)

it("requires auth on every v1 route except the published taxonomy and the checkout session", () => {
  for (const { endpoint } of declaredEndpoints()) {
    if (!endpoint.path.startsWith("/v1/") || isPublic(endpoint.path, endpoint.method)) {
      continue
    }
    const operation = operationFor(doc, toOpenApiPath(endpoint.path), endpoint.method)

    expect(operation?.security.length).toBeGreaterThan(0)
  }

  for (const route of publicRoutes) {
    const operation = operationFor(doc, toOpenApiPath(route.path), route.method)

    expect(operation?.security ?? []).toEqual([])
  }

  // Minting a session is a merchant write and stays behind the secret key.
  const create = operationFor(doc, "/v1/checkout_sessions", "POST")

  expect(create?.security.some((requirement) => "merchantKey" in requirement)).toBe(true)

  const tokens = operationFor(doc, "/v1/tokens", "POST")

  expect(tokens?.security.some((requirement) => "publishableKey" in requirement)).toBe(true)
  expect(tokens?.security.some((requirement) => "merchantKey" in requirement)).toBe(false)
})

it("requires the operator token on every admin route and nothing else", () => {
  const admin = declaredEndpoints().filter(({ endpoint }) => endpoint.path.startsWith("/admin/v1/"))

  expect(admin.length).toBeGreaterThan(0)
  for (const { endpoint } of admin) {
    const operation = operationFor(doc, toOpenApiPath(endpoint.path), endpoint.method)

    expect(operation?.security.some((requirement) => "operatorToken" in requirement)).toBe(true)
    expect(operation?.security.some((requirement) => "merchantKey" in requirement)).toBe(false)
  }
})

it("documents a 500 for every operation", () => {
  for (const { endpoint } of declaredEndpoints()) {
    const operation = operationFor(doc, toOpenApiPath(endpoint.path), endpoint.method)

    expect(operation?.responses["500"]).toBeDefined()
  }
})

it("requires the idempotency header on every POST except the inbound PSP webhook", () => {
  for (const { endpoint } of declaredEndpoints()) {
    if (endpoint.method !== "POST") {
      continue
    }
    const operation = operationFor(doc, toOpenApiPath(endpoint.path), endpoint.method)
    const header = operation?.parameters.find(
      (parameter) => parameter.name === "Idempotency-Key" && parameter.in === "header"
    )

    const carriesRequestKey = endpoint.path === "/v1/public/products/:id/pay"
    if (endpoint.path.startsWith("/webhooks/") || carriesRequestKey) {
      expect(header).toBeUndefined()
      continue
    }
    expect(header?.required).toBe(true)
  }
})

it("requires the idempotency header on every non-POST write", () => {
  const writes = [
    { path: "/v1/merchant", method: "PATCH" },
    { path: "/v1/routing", method: "PUT" },
    { path: "/v1/connector_accounts/:id", method: "PATCH" },
    { path: "/v1/connector_accounts/:id", method: "DELETE" },
    { path: "/v1/products/:id", method: "PATCH" },
    { path: "/v1/products/:id", method: "DELETE" },
    { path: "/v1/prices/:id", method: "PATCH" },
    { path: "/v1/prices/:id", method: "DELETE" },
    { path: "/v1/prices/:id/currency_prices", method: "PUT" }
  ] as const

  for (const write of writes) {
    const operation = operationFor(doc, toOpenApiPath(write.path), write.method)
    const header = operation?.parameters.find(
      (parameter) => parameter.name === "Idempotency-Key" && parameter.in === "header"
    )

    expect(header?.required, `${write.method} ${write.path}`).toBe(true)
  }
})

it("keeps the openapi path out of the route table", () => {
  expect(OPENAPI_PATH).toBe("/openapi.json")
  expect(declaredEndpoints().map(({ endpoint }) => routeOf(endpoint))).not.toContain(`GET ${OPENAPI_PATH}`)
  expect(doc.paths[OPENAPI_PATH]).toBeUndefined()
})
