import { Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { IdGenerator } from "@zepay/domain"
import { OPENAPI_PATH, ZepayApi } from "@zepay/api-spec"
import { Bindings } from "../env.ts"
import { MerchantAuthLive, OperatorAuthLive, PublishableKeyAuthLive } from "./auth.ts"
import { AuthCallbackLive, AuthLive } from "./auth-api.ts"
import { MailerLive } from "../mail/mailer.ts"
import { PaymentsLive, RefundsLive } from "./payments.ts"
import { PayoutsLive } from "./payouts.ts"
import { AnalyticsLive, ConnectorAccountsLive, ErrorsLive, FraudLive, RoutingLive, WebhooksLive } from "./admin.ts"
import { AdminLive } from "./operator.ts"
import { SellerKeysLive } from "./keys.ts"
import { MerchantLive } from "./merchant.ts"
import { TokensLive } from "../vault/http.ts"
import { PspWebhooksLive, SystemLive } from "./system.ts"
import { CheckoutSessionsLive, PublicCheckoutSessionsLive } from "./checkout.ts"
import { AccessLive } from "./access.ts"
import { CheckoutsLive } from "./checkouts.ts"
import { PricesLive, ProductsLive, PublicProductsLive } from "./products.ts"
import { RatesLive } from "../rates/service.ts"
import { PublicSubscriptionsLive, SubscriptionsLive } from "./subscriptions.ts"
import { ReconciliationLive } from "./reconciliation.ts"

const Groups = Layer.mergeAll(
  SystemLive,
  AdminLive,
  AuthLive,
  AuthCallbackLive,
  MerchantLive,
  PaymentsLive,
  PayoutsLive,
  RefundsLive,
  TokensLive,
  ConnectorAccountsLive,
  RoutingLive,
  FraudLive,
  WebhooksLive,
  ErrorsLive,
  AnalyticsLive,
  SellerKeysLive,
  PspWebhooksLive,
  CheckoutSessionsLive,
  PublicCheckoutSessionsLive,
  CheckoutsLive,
  AccessLive,
  ProductsLive,
  PricesLive,
  PublicProductsLive,
  SubscriptionsLive,
  PublicSubscriptionsLive,
  ReconciliationLive
)

const Handlers = Groups.pipe(
  Layer.provide(Layer.mergeAll(MerchantAuthLive, PublishableKeyAuthLive, OperatorAuthLive, MailerLive))
)

export const ApiLive = HttpApiBuilder.layer(ZepayApi, { openapiPath: OPENAPI_PATH }).pipe(
  Layer.provide(Handlers)
)

export const ApiLayer = (env: Env) =>
  ApiLive.pipe(
    Layer.provide(
      RatesLive.pipe(
        Layer.provide(Layer.merge(FetchHttpClient.layer, Layer.succeed(Bindings, env)))
      )
    ),
    Layer.provide(Layer.succeed(Bindings, env)),
    Layer.provide(IdGenerator.layer)
  )
