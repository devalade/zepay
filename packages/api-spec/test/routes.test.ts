import { expect, it } from "@effect/vitest"
import { ZepayApi } from "@zepay/api-spec"
import { declaredEndpoints, routeOf } from "./support.ts"

const specRoutes = [
  "POST /admin/v1/merchants",
  "GET /admin/v1/merchants",
  "GET /admin/v1/merchants/:id",
  "POST /admin/v1/merchants/:id/keys",
  "POST /admin/v1/merchants/:id/live-keys",
  "GET /admin/v1/merchants/:id/keys",
  "POST /admin/v1/keys/:id/revoke",
  "POST /v1/auth/email-link",
  "PUT /v1/auth/mode",
  "POST /v1/auth/confirmation",
  "PUT /v1/auth/confirmation",
  "POST /v1/auth/sign-out",
  "GET /v1/keys",
  "POST /v1/keys",
  "POST /v1/keys/:id/revoke",
  "GET /auth/callback",
  "GET /v1/merchant",
  "PATCH /v1/merchant",
  "POST /v1/payments",
  "GET /v1/payments",
  "GET /v1/payments/counts",
  "GET /v1/payments/:id",
  "POST /v1/payments/:id/confirm",
  "POST /v1/payments/:id/capture",
  "POST /v1/payments/:id/cancel",
  "PUT /v1/payments/:id/fraud",
  "POST /v1/refunds",
  "GET /v1/refunds/:id",
  "GET /v1/refunds/counts",
  "POST /v1/payouts",
  "GET /v1/payouts",
  "GET /v1/payouts/counts",
  "GET /v1/payouts/:id",
  "POST /v1/tokens",
  "POST /v1/checkout_sessions",
  "POST /v1/checkouts",
  "GET /v1/access/:userId",
  "GET /v1/public/checkout_sessions/:id",
  "POST /v1/public/checkout_sessions/:id/card_tokens",
  "POST /v1/public/checkout_sessions/:id/confirm",
  "GET /v1/products",
  "POST /v1/products",
  "GET /v1/products/:id",
  "PATCH /v1/products/:id",
  "DELETE /v1/products/:id",
  "GET /v1/products/:id/prices",
  "POST /v1/products/:id/prices",
  "GET /v1/products/:id/images",
  "PUT /v1/products/:id/images",
  "PATCH /v1/prices/:id",
  "DELETE /v1/prices/:id",
  "PUT /v1/prices/:id/currency_prices",
  "GET /v1/public/products/:id/quote",
  "POST /v1/public/products/:id/pay",
  "GET /v1/subscriptions",
  "GET /v1/subscription_counts",
  "GET /v1/subscriptions/:id",
  "POST /v1/subscriptions/:id/cancel",
  "GET /v1/public/subscriptions/:token",
  "POST /v1/public/subscriptions/:token/cancel",
  "POST /v1/public/subscriptions/:token/renewal",
  "GET /v1/connector_accounts",
  "POST /v1/connector_accounts",
  "PATCH /v1/connector_accounts/:id",
  "DELETE /v1/connector_accounts/:id",
  "POST /v1/connector_accounts/:id/test",
  "GET /v1/routing",
  "PUT /v1/routing",
  "POST /v1/routing/simulate",
  "GET /v1/fraud_rules",
  "PUT /v1/fraud_rules",
  "GET /v1/webhook_endpoints",
  "POST /v1/webhook_endpoints",
  "GET /v1/webhook_endpoints/:id",
  "PATCH /v1/webhook_endpoints/:id",
  "POST /v1/webhook_endpoints/:id/roll_secret",
  "POST /v1/webhook_endpoints/:id/test",
  "GET /v1/webhook_endpoints/:id/deliveries",
  "GET /v1/events",
  "POST /v1/webhook_deliveries/:id/replay",
  "GET /v1/errors",
  "GET /v1/analytics/overview",
  "POST /v1/reconciliation/runs",
  "GET /v1/reconciliation/runs",
  "GET /v1/reconciliation/mismatches",
  "GET /v1/reconciliation/mismatches/counts",
  "POST /v1/reconciliation/mismatches/:id/resolve",
  "POST /webhooks/:connector/:connectorAccountId",
  "GET /health"
] as const

it("declares every SPEC §7 route exactly once", () => {
  const routes = declaredEndpoints().map(({ endpoint }) => routeOf(endpoint))

  expect(new Set(routes).size).toBe(routes.length)
  expect([...routes].sort()).toEqual([...specRoutes].sort())
})

it("declares the expected groups", () => {
  const byGroup = new Map<string, Array<string>>()
  for (const declared of declaredEndpoints()) {
    const routes = byGroup.get(declared.group) ?? []
    routes.push(routeOf(declared.endpoint))
    byGroup.set(declared.group, routes)
  }

  expect([...byGroup.keys()].sort()).toEqual(
    [
      "admin",
      "analytics",
      "apiKeys",
      "auth",
      "authCallback",
      "checkoutSessions",
      "checkouts",
      "access",
      "connectorAccounts",
      "errors",
      "fraud",
      "merchant",
      "payments",
      "payouts",
      "prices",
      "products",
      "pspWebhooks",
      "publicCheckoutSessions",
      "publicProducts",
      "publicSubscriptions",
      "reconciliation",
      "refunds",
      "routing",
      "subscriptions",
      "system",
      "tokens",
      "webhooks"
    ].sort()
  )
  expect(byGroup.get("payments")).toHaveLength(8)
  expect(byGroup.get("fraud")).toHaveLength(2)
  expect(byGroup.get("merchant")).toHaveLength(2)
  expect(byGroup.get("auth")).toHaveLength(5)
  expect(byGroup.get("apiKeys")).toHaveLength(3)
  expect(byGroup.get("authCallback")).toHaveLength(1)
  expect(byGroup.get("admin")).toHaveLength(7)
  expect(byGroup.get("checkoutSessions")).toHaveLength(1)
  expect(byGroup.get("checkouts")).toHaveLength(1)
  expect(byGroup.get("access")).toHaveLength(1)
  expect(byGroup.get("publicCheckoutSessions")).toHaveLength(3)
  expect(byGroup.get("webhooks")).toHaveLength(9)
  expect(byGroup.get("products")).toHaveLength(9)
  expect(byGroup.get("prices")).toHaveLength(3)
  expect(byGroup.get("publicProducts")).toHaveLength(2)
  expect(byGroup.get("subscriptions")).toHaveLength(4)
  expect(byGroup.get("publicSubscriptions")).toHaveLength(3)
  expect(byGroup.get("reconciliation")).toHaveLength(5)
  expect(ZepayApi.groups.system.endpoints.health.path).toBe("/health")
})

const unversioned = (path: string): boolean =>
  path === "/health" || path.startsWith("/webhooks/") || path.startsWith("/auth/")

it("keeps every route either versioned or on the operator and unversioned paths", () => {
  for (const { endpoint } of declaredEndpoints()) {
    if (!unversioned(endpoint.path)) {
      expect(endpoint.path.startsWith("/v1/") || endpoint.path.startsWith("/admin/v1/")).toBe(true)
    }
  }
})

it("gives every endpoint a success and at least one typed error", () => {
  for (const { endpoint, errorStatuses, successStatuses } of declaredEndpoints()) {
    expect(successStatuses.length, routeOf(endpoint)).toBeGreaterThan(0)
    expect(errorStatuses.length, routeOf(endpoint)).toBeGreaterThan(0)
    expect(errorStatuses).toContain(500)
  }
})

const creationRoutes = [
  "admin.createMerchant",
  "admin.createKey",
  "admin.enableLive",
  "apiKeys.create",
  "payments.create",
  "checkoutSessions.create",
  "checkouts.create",
  "refunds.create",
  "payouts.create",
  "tokens.create",
  "connectorAccounts.create",
  "webhooks.createEndpoint",
  "products.create",
  "products.createPrice",
  "publicProducts.pay",
  "publicCheckoutSessions.cardTokens",
  "publicSubscriptions.renewal"
] as const

const acceptedRoutes = ["reconciliation.start"] as const

it("answers creations with 201, accepted work with 202 and everything else with 200", () => {
  for (const { group, endpoint, successStatuses } of declaredEndpoints()) {
    const route = `${group}.${endpoint.identifier}`
    const expected = creationRoutes.some((creation) => creation === route)
      ? 201
      : acceptedRoutes.some((accepted) => accepted === route)
        ? 202
        : 200

    expect(successStatuses).toEqual([expected])
  }
})
