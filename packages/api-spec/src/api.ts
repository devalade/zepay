import { HttpApi, OpenApi } from "effect/http-api"
import { AdminGroup } from "./admin.ts"
import { AuthCallbackGroup, AuthGroup } from "./auth-api.ts"
import { SystemGroup } from "./system.ts"
import { PaymentsGroup } from "./payments.ts"
import { PayoutsGroup } from "./payouts.ts"
import { RefundsGroup } from "./refunds.ts"
import { TokensGroup } from "./tokens.ts"
import { ConnectorAccountsGroup } from "./connector-accounts.ts"
import { RoutingGroup } from "./routing.ts"
import { FraudGroup } from "./fraud.ts"
import { WebhooksGroup } from "./webhooks.ts"
import { ErrorsGroup } from "./taxonomy.ts"
import { SellerKeysGroup } from "./keys.ts"
import { AnalyticsGroup } from "./analytics.ts"
import { MerchantGroup } from "./merchant.ts"
import { PspWebhooksGroup } from "./psp-webhooks.ts"
import { CheckoutSessionsGroup, PublicCheckoutSessionsGroup } from "./checkout-sessions.ts"
import { AccessGroup } from "./access.ts"
import { CheckoutsGroup } from "./checkouts.ts"
import { PricesGroup, ProductsGroup, PublicProductsGroup } from "./products.ts"
import { ReconciliationGroup } from "./reconciliation.ts"
import { PublicSubscriptionsGroup, SubscriptionsGroup } from "./subscriptions.ts"

export const OPENAPI_PATH = "/openapi.json"

export const ZepayApi = HttpApi.make("Zepay")
  .add(
    SystemGroup,
    AdminGroup,
    AuthGroup,
    AuthCallbackGroup,
    MerchantGroup,
    PaymentsGroup,
    PayoutsGroup,
    RefundsGroup,
    TokensGroup,
    ConnectorAccountsGroup,
    RoutingGroup,
    FraudGroup,
    WebhooksGroup,
    ErrorsGroup,
    SellerKeysGroup,
    AnalyticsGroup,
    PspWebhooksGroup,
    CheckoutSessionsGroup,
    PublicCheckoutSessionsGroup,
    CheckoutsGroup,
    AccessGroup,
    ProductsGroup,
    PricesGroup,
    PublicProductsGroup,
    SubscriptionsGroup,
    PublicSubscriptionsGroup,
    ReconciliationGroup
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "Zepay API",
      version: "1.0.0",
      description:
        "One API, one error model, one webhook format for payment orchestration across connectors. Every failure returns the fixed error body described at GET /v1/errors."
    })
  )

export const openApiDocument = (): OpenApi.OpenAPISpec => OpenApi.fromApi(ZepayApi)
