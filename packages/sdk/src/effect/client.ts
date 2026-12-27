import { Context, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import type { HttpClientError, HttpClientResponse } from "effect/http"
import { HttpApiClient, HttpApiMiddleware } from "effect/http-api"
import {
  IdempotencyKey,
  MerchantAuth,
  OperatorAuth,
  ProductImageUpload,
  PublishableKeyAuth,
  ZepayApi
} from "@zepay/api-spec"
import type {
  ApiKeyMode,
  AdminApiKey,
  AdminApiKeyCreateRequest,
  AdminApiKeyCreated,
  AdminApiKeyPage,
  AdminKeyListQuery,
  AdminLiveKeys,
  AdminMerchant,
  AdminMerchantCreateRequest,
  AdminMerchantListQuery,
  AdminMerchantPage,
  AnalyticsOverview,
  AnalyticsOverviewQuery,
  ConnectorAccount,
  ConnectorAccountCreateRequest,
  ConnectorAccountPage,
  ConnectorAccountTestResult,
  ConnectorAccountUpdateRequest,
  ConnectorName,
  Access,
  Checkout,
  CheckoutCreateRequest,
  CheckoutSessionConfirmRequest,
  CheckoutSessionCreateRequest,
  CheckoutSessionView,
  CursorQuery,
  EmailAddress,
  EmailLinkSent,
  ErrorTaxonomyResponse,
  EventListQuery,
  HealthResponse,
  MerchantProfile,
  ConfirmationSent,
  Confirmed,
  ModeSwitchRequest,
  MerchantUpdateRequest,
  SignedOut,
  PaymentCancelRequest,
  PaymentCaptureRequest,
  PaymentCounts,
  PaymentCountsQuery,
  PaymentCreateRequest,
  PaymentEventPage,
  PaymentListQuery,
  PaymentPage,
  PaymentFraudRequest,
  PaymentView,
  PayoutCounts,
  PayoutCountsQuery,
  PayoutCreateRequest,
  PayoutListQuery,
  PayoutPage,
  PriceCreateRequest,
  PricePage,
  PriceUpdateRequest,
  ProductCreateRequest,
  ProductImages,
  ProductImagesReplaceRequest,
  ProductPage,
  ProductView,
  ProductUpdateRequest,
  PublicCheckout,
  PublicCheckoutRequest,
  PublicQuote,
  PublicQuoteQuery,
  PublicRenewalRequest,
  SubscriberView,
  SubscriptionCounts,
  SubscriptionCountsQuery,
  SubscriptionDetail,
  SubscriptionListQuery,
  SubscriptionPage,
  CurrencyPricesReplaceRequest,
  PspWebhookAcknowledgement,
  ReconciliationMismatch,
  ReconciliationMismatchCountQuery,
  ReconciliationMismatchCounts,
  ReconciliationMismatchPage,
  ReconciliationMismatchesQuery,
  ReconciliationResolveRequest,
  ReconciliationRunPage,
  ReconciliationRunsQuery,
  ReconciliationRunsStarted,
  ReconciliationRunRequest,
  RefundCounts,
  RefundCreateRequest,
  RoutingConfig,
  RoutingSimulation,
  RoutingSimulationRequest,
  SellerApiKey,
  SellerApiKeyCreateRequest,
  SellerApiKeyCreated,
  SellerApiKeyPage,
  TokenCreateRequest,
  TokenCreateResponse,
  WebhookDelivery,
  WebhookDeliveryPage,
  WebhookEndpoint,
  WebhookEndpointCreateRequest,
  WebhookEndpointCreated,
  WebhookEndpointPage,
  WebhookEndpointSecret,
  WebhookEndpointUpdateRequest
} from "@zepay/api-spec"
import type {
  ApiKeyId,
  CheckoutSessionId,
  ConnectorAccountId,
  FraudRules,
  MerchantId,
  PaymentId,
  PaymentIntent,
  Payout,
  PayoutId,
  Price,
  PriceId,
  Product,
  ProductId,
  ReconciliationMismatchId,
  Refund,
  RefundId,
  Subscription,
  SubscriptionId,
  WebhookId
} from "@zepay/domain"
import type { PriceName, ProductName, SoldName, ZepayConfig } from "../config.ts"
import { toZepayFailure } from "./errors.ts"
import type { ZepayFailure } from "./errors.ts"

type ConnectorAccountPageBody = typeof ConnectorAccountPage.Type

type WebhookEndpointPageBody = typeof WebhookEndpointPage.Type

type ProductPageBody = typeof ProductPage.Type

type PayoutPageBody = typeof PayoutPage.Type

type PricePageBody = typeof PricePage.Type

type SubscriptionPageBody = typeof SubscriptionPage.Type

export interface ZepayClientOptions {
  readonly baseUrl: string | URL
  readonly apiKey?: string
  readonly credentials?: RequestCredentials
  readonly idempotencyKey?: () => IdempotencyKey
  readonly httpClient?: HttpClient.HttpClient
}

export interface AdminClient {
  readonly createMerchant: (
    request: AdminMerchantCreateRequest,
    idempotencyKey?: string
  ) => Effect.Effect<AdminMerchant, ZepayFailure>
  readonly listMerchants: (query?: AdminMerchantListQuery) => Effect.Effect<AdminMerchantPage, ZepayFailure>
  readonly getMerchant: (id: MerchantId) => Effect.Effect<AdminMerchant, ZepayFailure>
  readonly createKey: (
    merchantId: MerchantId,
    request: AdminApiKeyCreateRequest,
    idempotencyKey?: string
  ) => Effect.Effect<AdminApiKeyCreated, ZepayFailure>
  readonly enableLive: (merchantId: MerchantId, idempotencyKey?: string) => Effect.Effect<AdminLiveKeys, ZepayFailure>
  readonly listKeys: (
    merchantId: MerchantId,
    query?: AdminKeyListQuery
  ) => Effect.Effect<AdminApiKeyPage, ZepayFailure>
  readonly revokeKey: (id: ApiKeyId, idempotencyKey?: string) => Effect.Effect<AdminApiKey, ZepayFailure>
}

export interface OperatorClientOptions {
  readonly baseUrl: string | URL
  readonly operatorToken: string
  readonly idempotencyKey?: () => IdempotencyKey
  readonly httpClient?: HttpClient.HttpClient
}

export interface OperatorClient {
  readonly admin: AdminClient
}

export interface NamedCheckoutRequest<Sold extends string = string, Price extends string = string> extends Omit<CheckoutCreateRequest, "productId" | "priceId"> {
  /** A name from your zepay.config file, such as `pro.monthly`, or a product's ID. */
  readonly productId: Sold
  /** The price the page selects first. A name like `pro.monthly` already says it. */
  readonly priceId?: Price
}

export interface UserAccess<Name extends string = string> extends Access {
  /** Can this user use this product now? Say its name in your zepay.config file, or its ID. */
  readonly has: (product: Name) => boolean
}

/** Give it your file's type, `ZepayClient<typeof config>`, and your editor completes the names you sell. */
export interface ZepayClient<Config extends ZepayConfig = ZepayConfig> {
  readonly system: {
    readonly health: () => Effect.Effect<HealthResponse, ZepayFailure>
  }
  readonly auth: {
    readonly requestEmailLink: (email: EmailAddress) => Effect.Effect<EmailLinkSent, ZepayFailure>
    /** For a signed-in browser. A key says its own mode. */
    readonly switchMode: (mode: ApiKeyMode) => Effect.Effect<ModeSwitchRequest, ZepayFailure>
    /** For a signed-in browser: emails the seller a code, asked before live money or live keys move. */
    readonly sendCode: () => Effect.Effect<ConfirmationSent, ZepayFailure>
    readonly confirm: (code: string) => Effect.Effect<Confirmed, ZepayFailure>
    readonly signOut: () => Effect.Effect<SignedOut, ZepayFailure>
  }
  readonly merchant: {
    readonly get: () => Effect.Effect<MerchantProfile, ZepayFailure>
    readonly update: (
      merchant: MerchantUpdateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<MerchantProfile, ZepayFailure>
  }
  readonly payments: {
    readonly create: (
      payment: PaymentCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<PaymentIntent, ZepayFailure>
    readonly get: (id: PaymentId) => Effect.Effect<PaymentView, ZepayFailure>
    readonly list: (query?: PaymentListQuery) => Effect.Effect<PaymentPage, ZepayFailure>
    readonly counts: (query?: PaymentCountsQuery) => Effect.Effect<PaymentCounts, ZepayFailure>
    readonly confirm: (id: PaymentId, idempotencyKey?: string) => Effect.Effect<PaymentIntent, ZepayFailure>
    readonly capture: (
      id: PaymentId,
      capture?: PaymentCaptureRequest,
      idempotencyKey?: string
    ) => Effect.Effect<PaymentIntent, ZepayFailure>
    readonly cancel: (
      id: PaymentId,
      cancel?: PaymentCancelRequest,
      idempotencyKey?: string
    ) => Effect.Effect<PaymentIntent, ZepayFailure>
    /** Marks a payment as fraud, or takes the mark back and lets the shopper pay again. */
    readonly markFraud: (
      id: PaymentId,
      mark: PaymentFraudRequest,
      idempotencyKey?: string
    ) => Effect.Effect<PaymentView, ZepayFailure>
  }
  readonly refunds: {
    readonly create: (refund: RefundCreateRequest, idempotencyKey?: string) => Effect.Effect<Refund, ZepayFailure>
    readonly get: (id: RefundId) => Effect.Effect<Refund, ZepayFailure>
    readonly counts: () => Effect.Effect<RefundCounts, ZepayFailure>
  }
  readonly payouts: {
    readonly create: (
      payout: PayoutCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Payout, ZepayFailure>
    readonly get: (id: PayoutId) => Effect.Effect<Payout, ZepayFailure>
    readonly list: (query?: PayoutListQuery) => Effect.Effect<PayoutPageBody, ZepayFailure>
    readonly counts: (query?: PayoutCountsQuery) => Effect.Effect<PayoutCounts, ZepayFailure>
  }
  readonly tokens: {
    readonly create: (
      token: TokenCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<TokenCreateResponse, ZepayFailure>
  }
  readonly checkouts: {
    /** A payment page for one of your users. Send them to `url`. */
    readonly create: (
      request: NamedCheckoutRequest<SoldName<Config>, PriceName<Config>>,
      idempotencyKey?: string
    ) => Effect.Effect<Checkout, ZepayFailure>
  }
  readonly access: {
    /** The products this user can use now, by your own ID for them. */
    readonly get: (userId: string) => Effect.Effect<UserAccess<ProductName<Config>>, ZepayFailure>
  }
  readonly checkoutSessions: {
    readonly create: (
      request: CheckoutSessionCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<CheckoutSessionView, ZepayFailure>
  }
  readonly publicCheckoutSessions: {
    readonly get: (id: CheckoutSessionId) => Effect.Effect<CheckoutSessionView, ZepayFailure>
    readonly cardTokens: (
      id: CheckoutSessionId,
      request: TokenCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<TokenCreateResponse, ZepayFailure>
    readonly confirm: (
      id: CheckoutSessionId,
      request?: CheckoutSessionConfirmRequest,
      idempotencyKey?: string
    ) => Effect.Effect<PaymentIntent, ZepayFailure>
  }
  readonly connectorAccounts: {
    readonly list: () => Effect.Effect<ConnectorAccountPageBody, ZepayFailure>
    readonly create: (
      account: ConnectorAccountCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<ConnectorAccount, ZepayFailure>
    readonly update: (
      id: ConnectorAccountId,
      account: ConnectorAccountUpdateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<ConnectorAccount, ZepayFailure>
    /** Only an account no payment, refund or payout ever used; otherwise turn it off. */
    readonly remove: (
      id: ConnectorAccountId,
      idempotencyKey?: string
    ) => Effect.Effect<ConnectorAccount, ZepayFailure>
    readonly test: (
      id: ConnectorAccountId,
      idempotencyKey?: string
    ) => Effect.Effect<ConnectorAccountTestResult, ZepayFailure>
  }
  readonly routing: {
    readonly get: () => Effect.Effect<RoutingConfig, ZepayFailure>
    readonly put: (config: RoutingConfig, idempotencyKey?: string) => Effect.Effect<RoutingConfig, ZepayFailure>
    readonly simulate: (
      request: RoutingSimulationRequest,
      idempotencyKey?: string
    ) => Effect.Effect<RoutingSimulation, ZepayFailure>
  }
  readonly fraud: {
    readonly get: () => Effect.Effect<FraudRules, ZepayFailure>
    readonly put: (rules: FraudRules, idempotencyKey?: string) => Effect.Effect<FraudRules, ZepayFailure>
  }
  readonly webhooks: {
    readonly listEndpoints: (query?: CursorQuery) => Effect.Effect<WebhookEndpointPageBody, ZepayFailure>
    readonly createEndpoint: (
      endpoint: WebhookEndpointCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<WebhookEndpointCreated, ZepayFailure>
    readonly getEndpoint: (id: WebhookId) => Effect.Effect<WebhookEndpoint, ZepayFailure>
    readonly updateEndpoint: (
      id: WebhookId,
      endpoint: WebhookEndpointUpdateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<WebhookEndpoint, ZepayFailure>
    readonly rollSecret: (
      id: WebhookId,
      idempotencyKey?: string
    ) => Effect.Effect<WebhookEndpointSecret, ZepayFailure>
    readonly testEndpoint: (id: WebhookId, idempotencyKey?: string) => Effect.Effect<WebhookDelivery, ZepayFailure>
    readonly listDeliveries: (id: WebhookId, query?: CursorQuery) => Effect.Effect<WebhookDeliveryPage, ZepayFailure>
    readonly listEvents: (query?: EventListQuery) => Effect.Effect<PaymentEventPage, ZepayFailure>
    readonly replayDelivery: (id: string, idempotencyKey?: string) => Effect.Effect<WebhookDelivery, ZepayFailure>
  }
  readonly errors: {
    readonly taxonomy: () => Effect.Effect<ErrorTaxonomyResponse, ZepayFailure>
  }
  readonly apiKeys: {
    readonly list: (query?: CursorQuery) => Effect.Effect<SellerApiKeyPage, ZepayFailure>
    readonly create: (
      request: SellerApiKeyCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<SellerApiKeyCreated, ZepayFailure>
    readonly revoke: (id: ApiKeyId, idempotencyKey?: string) => Effect.Effect<SellerApiKey, ZepayFailure>
  }
  readonly analytics: {
    readonly overview: (query?: AnalyticsOverviewQuery) => Effect.Effect<AnalyticsOverview, ZepayFailure>
  }
  readonly pspWebhooks: {
    readonly receive: (
      connector: ConnectorName,
      connectorAccountId: ConnectorAccountId,
      body: string
    ) => Effect.Effect<PspWebhookAcknowledgement, ZepayFailure>
  }
  readonly products: {
    readonly create: (
      product: ProductCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Product, ZepayFailure>
    readonly list: (query?: CursorQuery) => Effect.Effect<ProductPageBody, ZepayFailure>
    readonly get: (id: ProductId) => Effect.Effect<ProductView, ZepayFailure>
    readonly update: (
      id: ProductId,
      product: ProductUpdateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Product, ZepayFailure>
    readonly remove: (id: ProductId, idempotencyKey?: string) => Effect.Effect<Product, ZepayFailure>
    readonly createPrice: (
      id: ProductId,
      price: PriceCreateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Price, ZepayFailure>
    readonly listPrices: (id: ProductId, query?: CursorQuery) => Effect.Effect<PricePageBody, ZepayFailure>
    readonly listImages: (id: ProductId) => Effect.Effect<ProductImages, ZepayFailure>
    readonly replaceImages: (
      id: ProductId,
      request: ProductImagesReplaceRequest,
      idempotencyKey?: string
    ) => Effect.Effect<ProductImages, ZepayFailure>
  }
  readonly media: {
    /**
     * Sends one picture as form data. The API reads its format from the bytes,
     * so the file's name and type are never trusted.
     */
    readonly uploadProductImage: (id: ProductId, file: File) => Effect.Effect<ProductImageUpload, ZepayFailure>
  }
  readonly prices: {
    readonly update: (
      id: PriceId,
      price: PriceUpdateRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Price, ZepayFailure>
    readonly remove: (id: PriceId, idempotencyKey?: string) => Effect.Effect<Price, ZepayFailure>
    readonly replaceCurrencyPrices: (
      id: PriceId,
      request: CurrencyPricesReplaceRequest,
      idempotencyKey?: string
    ) => Effect.Effect<Price, ZepayFailure>
  }
  readonly publicProducts: {
    readonly quote: (id: ProductId, query?: PublicQuoteQuery) => Effect.Effect<PublicQuote, ZepayFailure>
    readonly pay: (
      id: ProductId,
      request: PublicCheckoutRequest
    ) => Effect.Effect<PublicCheckout, ZepayFailure>
  }
  readonly subscriptions: {
    readonly list: (query?: SubscriptionListQuery) => Effect.Effect<SubscriptionPageBody, ZepayFailure>
    readonly counts: (query?: SubscriptionCountsQuery) => Effect.Effect<SubscriptionCounts, ZepayFailure>
    readonly get: (id: SubscriptionId) => Effect.Effect<SubscriptionDetail, ZepayFailure>
    readonly cancel: (id: SubscriptionId, idempotencyKey?: string) => Effect.Effect<Subscription, ZepayFailure>
  }
  readonly publicSubscriptions: {
    readonly get: (token: string) => Effect.Effect<SubscriberView, ZepayFailure>
    readonly cancel: (token: string) => Effect.Effect<SubscriberView, ZepayFailure>
    readonly renewal: (
      token: string,
      request: PublicRenewalRequest
    ) => Effect.Effect<PublicCheckout, ZepayFailure>
  }
  readonly reconciliation: {
    readonly start: (
      request: ReconciliationRunRequest,
      idempotencyKey?: string
    ) => Effect.Effect<ReconciliationRunsStarted, ZepayFailure>
    readonly listRuns: (query?: ReconciliationRunsQuery) => Effect.Effect<ReconciliationRunPage, ZepayFailure>
    readonly listMismatches: (
      query?: ReconciliationMismatchesQuery
    ) => Effect.Effect<ReconciliationMismatchPage, ZepayFailure>
    readonly countMismatches: (
      query?: ReconciliationMismatchCountQuery
    ) => Effect.Effect<ReconciliationMismatchCounts, ZepayFailure>
    readonly resolve: (
      id: ReconciliationMismatchId,
      request: ReconciliationResolveRequest,
      idempotencyKey?: string
    ) => Effect.Effect<ReconciliationMismatch, ZepayFailure>
  }
}

export const newIdempotencyKey = (): IdempotencyKey => Schema.decodeSync(IdempotencyKey)(crypto.randomUUID())

const decodedKey = Schema.decodeUnknownOption(IdempotencyKey)

const idempotencyHeaders = (candidate: string | undefined, generate: () => IdempotencyKey) => ({
  "Idempotency-Key": Option.getOrElse(Option.flatMap(Option.fromUndefinedOr(candidate), decodedKey), generate)
})

interface BearerMiddlewareOptions {
  readonly request: HttpClientRequest.HttpClientRequest
  readonly next: (
    request: HttpClientRequest.HttpClientRequest
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>
}

const bearer = (apiKey: string) => (options: BearerMiddlewareOptions) =>
  options.next(HttpClientRequest.setHeader(options.request, "authorization", `Bearer ${apiKey}`))

const transport = (
  client: HttpClient.HttpClient | undefined,
  credentials: RequestCredentials | undefined
): Layer.Layer<HttpClient.HttpClient> => {
  if (client !== undefined) {
    return Layer.succeed(HttpClient.HttpClient)(client)
  }
  return credentials === undefined
    ? FetchHttpClient.layer
    : FetchHttpClient.layer.pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials }))
      )
}

// `@zepay/api-spec` declares `error: ReadonlyArray<Schema.Top>`, so the generated client inherits
// `unknown` as its error and requirement channel. No schema in the definition needs a service.
const satisfiedRequirements = Context.makeUnsafe<unknown>(new Map())

const call = <A, E>(effect: Effect.Effect<A, E, unknown>): Effect.Effect<A, ZepayFailure> =>
  effect.pipe(Effect.mapError(toZepayFailure), Effect.provideContext(satisfiedRequirements))

const imageUpload = (
  baseUrl: string | URL,
  id: ProductId,
  file: File,
  apiKey: string,
  credentials: RequestCredentials | undefined
): Effect.Effect<ProductImageUpload, ZepayFailure> =>
  Effect.tryPromise({
    try: async () => {
      const body = new FormData()
      body.set("file", file)
      const init: RequestInit = apiKey === ""
        ? { method: "POST", body, credentials: credentials ?? "same-origin" }
        : {
            method: "POST",
            body,
            credentials: credentials ?? "same-origin",
            headers: { authorization: `Bearer ${apiKey}` }
          }
      const response = await fetch(new URL(`/v1/products/${id}/images`, baseUrl), init)
      const payload: unknown = await response.json()
      if (!response.ok) {
        throw payload
      }
      return Schema.decodeUnknownSync(ProductImageUpload)(payload)
    },
    catch: toZepayFailure
  })

const withHas = (access: Access): UserAccess => {
  const usable = new Set(access.products.flatMap(({ productId, key }) => (key === undefined ? [productId] : [productId, key])))
  return { ...access, has: (product) => usable.has(product) }
}

const make = Effect.fn("makeZepayClient")(function*(
  options: ZepayClientOptions
): Effect.fn.Return<ZepayClient> {
  const generateKey = options.idempotencyKey ?? newIdempotencyKey
  const keyOf = (candidate: string | undefined) => idempotencyHeaders(candidate, generateKey)

  const apiKey = options.apiKey ?? ""
  const client = yield* HttpApiClient.make(ZepayApi, { baseUrl: options.baseUrl }).pipe(
    // One merchant key fills both schemes. Each endpoint accepts one kind of key, so a publishable
    // key sent to a merchant route comes back as the typed `Unauthorized` error.
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClient(MerchantAuth, bearer(apiKey)),
        HttpApiMiddleware.layerClient(PublishableKeyAuth, bearer(apiKey)),
        HttpApiMiddleware.layerClient(OperatorAuth, bearer(""))
      )
    ),
    Effect.provide(transport(options.httpClient, options.credentials))
  )

  return {
    system: {
      health: () => call(client.system.health())
    },
    auth: {
      requestEmailLink: (email) => call(client.auth.requestEmailLink({ payload: { email }, headers: keyOf(undefined) })),
      switchMode: (mode) => call(client.auth.switchMode({ payload: { mode }, headers: keyOf(undefined) })),
      sendCode: () => call(client.auth.sendCode({ headers: keyOf(undefined) })),
      confirm: (code) => call(client.auth.confirm({ payload: { code }, headers: keyOf(undefined) })),
      signOut: () => call(client.auth.signOut({ headers: keyOf(undefined) }))
    },
    merchant: {
      get: () => call(client.merchant.get()),
      update: (merchant, idempotencyKey) =>
        call(client.merchant.update({ payload: merchant, headers: keyOf(idempotencyKey) }))
    },
    payments: {
      create: (payment, idempotencyKey) =>
        call(client.payments.create({ payload: payment, headers: keyOf(idempotencyKey) })),
      get: (id) => call(client.payments.get({ params: { id } })),
      list: (query) => call(client.payments.list({ query: query ?? {} })),
      counts: (query) => call(client.payments.counts({ query: query ?? {} })),
      confirm: (id, idempotencyKey) => call(client.payments.confirm({ params: { id }, headers: keyOf(idempotencyKey) })),
      capture: (id, capture, idempotencyKey) =>
        call(client.payments.capture({ params: { id }, payload: capture ?? {}, headers: keyOf(idempotencyKey) })),
      cancel: (id, cancel, idempotencyKey) =>
        call(client.payments.cancel({ params: { id }, payload: cancel ?? {}, headers: keyOf(idempotencyKey) })),
      markFraud: (id, mark, idempotencyKey) =>
        call(client.payments.markFraud({ params: { id }, payload: mark, headers: keyOf(idempotencyKey) }))
    },
    refunds: {
      create: (refund, idempotencyKey) => call(client.refunds.create({ payload: refund, headers: keyOf(idempotencyKey) })),
      get: (id) => call(client.refunds.get({ params: { id } })),
      counts: () => call(client.refunds.counts())
    },
    payouts: {
      create: (payout, idempotencyKey) =>
        call(client.payouts.create({ payload: payout, headers: keyOf(idempotencyKey) })),
      get: (id) => call(client.payouts.get({ params: { id } })),
      list: (query) => call(client.payouts.list({ query: query ?? {} })),
      counts: (query) => call(client.payouts.counts({ query: query ?? {} }))
    },
    tokens: {
      create: (token, idempotencyKey) => call(client.tokens.create({ payload: token, headers: keyOf(idempotencyKey) }))
    },
    checkouts: {
      create: (request, idempotencyKey) =>
        call(client.checkouts.create({ payload: request, headers: keyOf(idempotencyKey) }))
    },
    access: {
      get: (userId) => call(client.access.get({ params: { userId } })).pipe(Effect.map(withHas))
    },
    checkoutSessions: {
      create: (request, idempotencyKey) =>
        call(client.checkoutSessions.create({ payload: request, headers: keyOf(idempotencyKey) }))
    },
    publicCheckoutSessions: {
      get: (id) => call(client.publicCheckoutSessions.get({ params: { id } })),
      cardTokens: (id, request, idempotencyKey) =>
        call(
          client.publicCheckoutSessions.cardTokens({
            params: { id },
            payload: request,
            headers: keyOf(idempotencyKey)
          })
        ),
      confirm: (id, request, idempotencyKey) =>
        call(
          client.publicCheckoutSessions.confirm({
            params: { id },
            payload: request ?? {},
            headers: keyOf(idempotencyKey)
          })
        )
    },
    connectorAccounts: {
      list: () => call(client.connectorAccounts.list()),
      create: (account, idempotencyKey) =>
        call(client.connectorAccounts.create({ payload: account, headers: keyOf(idempotencyKey) })),
      update: (id, account, idempotencyKey) =>
        call(client.connectorAccounts.update({ params: { id }, payload: account, headers: keyOf(idempotencyKey) })),
      remove: (id, idempotencyKey) =>
        call(client.connectorAccounts.remove({ params: { id }, headers: keyOf(idempotencyKey) })),
      test: (id, idempotencyKey) =>
        call(client.connectorAccounts.test({ params: { id }, headers: keyOf(idempotencyKey) }))
    },
    routing: {
      get: () => call(client.routing.get()),
      put: (config, idempotencyKey) => call(client.routing.put({ payload: config, headers: keyOf(idempotencyKey) })),
      simulate: (request, idempotencyKey) =>
        call(client.routing.simulate({ payload: request, headers: keyOf(idempotencyKey) }))
    },
    fraud: {
      get: () => call(client.fraud.get()),
      put: (rules, idempotencyKey) => call(client.fraud.put({ payload: rules, headers: keyOf(idempotencyKey) }))
    },
    webhooks: {
      listEndpoints: (query) => call(client.webhooks.listEndpoints({ query: query ?? {} })),
      createEndpoint: (endpoint, idempotencyKey) =>
        call(client.webhooks.createEndpoint({ payload: endpoint, headers: keyOf(idempotencyKey) })),
      getEndpoint: (id) => call(client.webhooks.getEndpoint({ params: { id } })),
      updateEndpoint: (id, endpoint, idempotencyKey) =>
        call(
          client.webhooks.updateEndpoint({
            params: { id },
            payload: endpoint,
            headers: keyOf(idempotencyKey)
          })
        ),
      rollSecret: (id, idempotencyKey) =>
        call(client.webhooks.rollSecret({ params: { id }, headers: keyOf(idempotencyKey) })),
      testEndpoint: (id, idempotencyKey) =>
        call(client.webhooks.testEndpoint({ params: { id }, headers: keyOf(idempotencyKey) })),
      listDeliveries: (id, query) =>
        call(client.webhooks.listDeliveries({ params: { id }, query: query ?? {} })),
      listEvents: (query) => call(client.webhooks.listEvents({ query: query ?? {} })),
      replayDelivery: (id, idempotencyKey) =>
        call(client.webhooks.replayDelivery({ params: { id }, headers: keyOf(idempotencyKey) }))
    },
    errors: {
      taxonomy: () => call(client.errors.taxonomy())
    },
    apiKeys: {
      list: (query) => call(client.apiKeys.list({ query: query ?? {} })),
      create: (request, idempotencyKey) =>
        call(client.apiKeys.create({ payload: request, headers: keyOf(idempotencyKey) })),
      revoke: (id, idempotencyKey) =>
        call(client.apiKeys.revoke({ params: { id }, headers: keyOf(idempotencyKey) }))
    },
    analytics: {
      overview: (query) => call(client.analytics.overview({ query: query ?? {} }))
    },
    pspWebhooks: {
      receive: (connector, connectorAccountId, body) =>
        call(client.pspWebhooks.receive({ params: { connector, connectorAccountId }, payload: body }))
    },
    products: {
      create: (product, idempotencyKey) =>
        call(client.products.create({ payload: product, headers: keyOf(idempotencyKey) })),
      list: (query) => call(client.products.list({ query: query ?? {} })),
      get: (id) => call(client.products.get({ params: { id } })),
      update: (id, product, idempotencyKey) =>
        call(client.products.update({ params: { id }, payload: product, headers: keyOf(idempotencyKey) })),
      remove: (id, idempotencyKey) =>
        call(client.products.remove({ params: { id }, headers: keyOf(idempotencyKey) })),
      createPrice: (id, price, idempotencyKey) =>
        call(client.products.createPrice({ params: { id }, payload: price, headers: keyOf(idempotencyKey) })),
      listPrices: (id, query) => call(client.products.listPrices({ params: { id }, query: query ?? {} })),
      listImages: (id) => call(client.products.listImages({ params: { id } })),
      replaceImages: (id, request, idempotencyKey) =>
        call(
          client.products.replaceImages({
            params: { id },
            payload: request,
            headers: keyOf(idempotencyKey)
          })
        )
    },
    media: {
      uploadProductImage: (id, file) => imageUpload(options.baseUrl, id, file, apiKey, options.credentials)
    },
    prices: {
      update: (id, price, idempotencyKey) =>
        call(client.prices.update({ params: { id }, payload: price, headers: keyOf(idempotencyKey) })),
      remove: (id, idempotencyKey) =>
        call(client.prices.remove({ params: { id }, headers: keyOf(idempotencyKey) })),
      replaceCurrencyPrices: (id, request, idempotencyKey) =>
        call(
          client.prices.replaceCurrencyPrices({
            params: { id },
            payload: request,
            headers: keyOf(idempotencyKey)
          })
        )
    },
    publicProducts: {
      quote: (id, query) => call(client.publicProducts.quote({ params: { id }, query: query ?? {} })),
      pay: (id, request) => call(client.publicProducts.pay({ params: { id }, payload: request }))
    },
    subscriptions: {
      list: (query) => call(client.subscriptions.list({ query: query ?? {} })),
      counts: (query) => call(client.subscriptions.counts({ query: query ?? {} })),
      get: (id) => call(client.subscriptions.get({ params: { id } })),
      cancel: (id, idempotencyKey) =>
        call(client.subscriptions.cancel({ params: { id }, headers: keyOf(idempotencyKey) }))
    },
    publicSubscriptions: {
      get: (token) => call(client.publicSubscriptions.get({ params: { token } })),
      cancel: (token) =>
        call(client.publicSubscriptions.cancel({ params: { token }, headers: keyOf(undefined) })),
      renewal: (token, request) =>
        call(
          client.publicSubscriptions.renewal({
            params: { token },
            payload: request,
            headers: keyOf(undefined)
          })
        )
    },
    reconciliation: {
      start: (request, idempotencyKey) =>
        call(client.reconciliation.start({ payload: request, headers: keyOf(idempotencyKey) })),
      listRuns: (query) => call(client.reconciliation.listRuns({ query: query ?? {} })),
      listMismatches: (query) => call(client.reconciliation.listMismatches({ query: query ?? {} })),
      countMismatches: (query) =>
        call(client.reconciliation.countMismatches({ query: query ?? {} })),
      resolve: (id, request, idempotencyKey) =>
        call(
          client.reconciliation.resolve({
            params: { id },
            payload: request,
            headers: keyOf(idempotencyKey)
          })
        )
    }
  }
})

/**
 * The whole API as Effect programs.
 *
 * ```ts
 * import type config from "./zepay.config.ts"
 *
 * const zepay = yield* makeZepayClient<typeof config>({ baseUrl, apiKey })
 * const { url } = yield* zepay.checkouts.create({ productId: "pro.monthly", user: { id: "user_123" } })
 * ```
 */
export const makeZepayClient = <Config extends ZepayConfig = ZepayConfig>(options: ZepayClientOptions): Effect.Effect<ZepayClient<Config>> =>
  make(options)

export const makeOperatorClient = Effect.fn("makeOperatorClient")(function*(
  options: OperatorClientOptions
): Effect.fn.Return<OperatorClient> {
  const generateKey = options.idempotencyKey ?? newIdempotencyKey
  const keyOf = (candidate: string | undefined) => idempotencyHeaders(candidate, generateKey)

  const client = yield* HttpApiClient.make(ZepayApi, { baseUrl: options.baseUrl }).pipe(
    Effect.provide(
      Layer.mergeAll(
        HttpApiMiddleware.layerClient(MerchantAuth, bearer("")),
        HttpApiMiddleware.layerClient(PublishableKeyAuth, bearer("")),
        HttpApiMiddleware.layerClient(OperatorAuth, bearer(options.operatorToken))
      )
    ),
    Effect.provide(transport(options.httpClient, undefined))
  )

  return {
    admin: {
      createMerchant: (request, idempotencyKey) =>
        call(client.admin.createMerchant({ payload: request, headers: keyOf(idempotencyKey) })),
      listMerchants: (query) => call(client.admin.listMerchants({ query: query ?? {} })),
      getMerchant: (id) => call(client.admin.getMerchant({ params: { id } })),
      createKey: (merchantId, request, idempotencyKey) =>
        call(
          client.admin.createKey({
            params: { id: merchantId },
            payload: request,
            headers: keyOf(idempotencyKey)
          })
        ),
      listKeys: (merchantId, query) =>
        call(client.admin.listKeys({ params: { id: merchantId }, query: query ?? {} })),
      enableLive: (merchantId, idempotencyKey) =>
        call(client.admin.enableLive({ params: { id: merchantId }, headers: keyOf(idempotencyKey) })),
      revokeKey: (id, idempotencyKey) =>
        call(client.admin.revokeKey({ params: { id }, headers: keyOf(idempotencyKey) }))
    }
  }
})
