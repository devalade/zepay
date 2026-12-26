import { expect, it } from "@effect/vitest"
import { ZepayApi } from "@zepay/api-spec"
import type { DomainErrorTag } from "@zepay/domain"
import type { ApiErrorTag, OperatorClient, ZepayClient } from "../../src/effect/index.ts"
import type { DefinitionClient } from "./support.ts"

// Compile-time only: the browser-only callback group is left out of the SDK.
type BrowserOnlyGroup = "authCallback"

type MerchantGroup = Exclude<keyof DefinitionClient, "admin" | BrowserOnlyGroup>

type Methods<Group extends MerchantGroup> = keyof DefinitionClient[Group]

type Missing<Group extends MerchantGroup> = Exclude<Methods<Group>, keyof ZepayClient[Group]>

type Extra<Group extends MerchantGroup> = Exclude<keyof ZepayClient[Group], Methods<Group>>

type SameMethods<Group extends MerchantGroup> = [Missing<Group>, Extra<Group>] extends [never, never] ? true
  : false

type Parity = { readonly [Group in MerchantGroup]: SameMethods<Group> }

type SameNames<Left extends string, Right extends string> = [Exclude<Left, Right>, Exclude<Right, Left>] extends [
  never,
  never
]
  ? true
  : false

// Compile-time only: an endpoint or group added to or removed from the definition stops this
// literal from satisfying `Parity`, and a tag missing from the client error union stops it from
// being assignable to the domain tags.
const parity = {
  system: true,
  auth: true,
  merchant: true,
  payments: true,
  refunds: true,
  payouts: true,
  tokens: true,
  connectorAccounts: true,
  routing: true,
  fraud: true,
  webhooks: true,
  errors: true,
  apiKeys: true,
  analytics: true,
  pspWebhooks: true,
  checkouts: true,
  access: true,
  checkoutSessions: true,
  publicCheckoutSessions: true,
  products: true,
  prices: true,
  publicProducts: true,
  subscriptions: true,
  publicSubscriptions: true,
  reconciliation: true
} satisfies Parity

const adminParity: SameNames<keyof DefinitionClient["admin"], keyof OperatorClient["admin"]> = true

const coveredTags: ReadonlyArray<DomainErrorTag | "InternalError"> = [
  "ConnectorDeclined",
  "ConnectorTimeout",
  "ConnectorUnavailable",
  "ConnectorRateLimited",
  "ConnectorAuthFailed",
  "ConnectorInvalidRequest",
  "ConnectorUnexpectedResponse",
  "InvalidTransition",
  "IdempotencyConflict",
  "AmountExceedsCapturable",
  "PaymentNotFound",
  "NoEligibleConnector",
  "AllConnectorsFailed",
  "PaymentBlocked",
  "VaultTokenInvalid",
  "MerchantNotFound",
  "Unauthorized",
  "Forbidden",
  "ValidationFailed",
  "RateLimited",
  "ProductNotFound",
  "PriceNotFound",
  "CurrencyNotOffered",
  "RatesUnavailable",
  "SubscriptionNotFound",
  "InvalidSubscriptionTransition",
  "SubscriptionLinkInvalid",
  "EmailUnavailable",
  "CheckoutSessionNotFound",
  "CheckoutSessionExpired",
  "CheckoutLinkInvalid",
  "ConnectorAccountInUse",
  "ReconciliationMismatchNotFound",
  "PayoutNotFound",
  "RecipientNotFound",
  "InsufficientProviderBalance",
  "PayoutLimitExceeded",
  "PayoutNotAllowed",
  "PayoutRejected",
  "WebhookEndpointNotFound",
  "WebhookDeliveryNotFound",
  "WebhookDeliveryNotReplayable",
  "InternalError"
] satisfies ReadonlyArray<ApiErrorTag>

type SameTags<Left extends string, Right extends string> = [Left] extends [Right]
  ? ([Right] extends [Left] ? true : false)
  : false

// Compile-time only: true only while the client error union and the domain tags are the same set.
const tagsMatch: SameTags<ApiErrorTag, DomainErrorTag | "InternalError"> = true

it("covers every group of the definition", () => {
  // The sign-in callback is a browser redirect, so the SDK leaves it out.
  expect([...Object.keys(parity), "admin", "authCallback"].sort()).toEqual(Object.keys(ZepayApi.groups).sort())
})

it("covers every admin endpoint in the operator client", () => {
  expect(adminParity).toBe(true)
})

it("covers every error tag the API can return", () => {
  expect(tagsMatch).toBe(true)
  expect(coveredTags).toHaveLength(43)
})
