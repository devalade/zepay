import type { PriceName, ProductName, SoldName, ZepayConfig } from "./config.ts"
import { ZepayError } from "./error.ts"
import { Connection } from "./http.ts"
import type { RequestOptions, WriteOptions } from "./http.ts"
import type { Read } from "./fields.ts"
import { readSecretKey } from "./key.ts"
import type { SecretKey } from "./key.ts"
import {
  readAccess,
  readCheckout,
  readNewProduct,
  readPayment,
  readPayout,
  readPrice,
  readProduct,
  readRefund,
  readSubscription,
  readSubscriptionDetail
} from "./models.ts"
import type {
  Access,
  Checkout,
  Currency,
  Interval,
  Mode,
  Money,
  Payment,
  PaymentState,
  Payout,
  Price,
  Product,
  Recipient,
  Refund,
  Subscription,
  SubscriptionDetail
} from "./models.ts"
import { listOf } from "./pages.ts"
import type { List, Page, PageQuery } from "./pages.ts"
import { settle } from "./result.ts"
import type { Result } from "./result.ts"
import { webhookHandler } from "./webhooks.ts"
import type { WebhookHandler, WebhookHandlers, WebhookOptions } from "./webhooks.ts"

export interface ZepayOptions {
  /** `sk_test_…` or `sk_live_…`. ZEPAY_SECRET_KEY is used otherwise. */
  readonly secretKey?: string | undefined
  /** How long one try may take, in milliseconds. 30 seconds unless you say so. */
  readonly timeout?: number | undefined
  /** How many times a call that failed for a passing reason is sent again. 2 unless you say so. */
  readonly retries?: number | undefined
  /** Another Zepay installation, or one on your machine. */
  readonly baseUrl?: string | undefined
  /** Your own `fetch`, for tests or a proxy. */
  readonly fetch?: typeof fetch | undefined
}

export interface CheckoutRequest<Config extends ZepayConfig = ZepayConfig> {
  /** What to sell: a name from your zepay.config file, such as `pro.monthly`, or a product's ID. */
  readonly product: SoldName<Config>
  /** The ID or name of the price to select first. A name like `pro.monthly` already says it. */
  readonly price?: PriceName<Config> | undefined
  /** Who is buying: your own ID for them, and their email if you know it. */
  readonly user: { readonly id: string; readonly email?: string | undefined }
  /** Where to send them after they paid. `payment_id` is added to it. */
  readonly returnTo?: string | undefined
}

export interface PaymentQuery extends PageQuery {
  readonly state?: PaymentState | undefined
  readonly currency?: Currency | undefined
  /** Part of an email, an ID or a description. */
  readonly search?: string | undefined
  readonly createdAfter?: Date | undefined
  readonly createdBefore?: Date | undefined
}

export interface RefundRequest {
  /** How much to give back, in the smallest unit. Everything that is left unless you say so. */
  readonly amount?: number | undefined
  readonly reason?: string | undefined
}

export interface NewPrice {
  /** The name your code calls it by, such as `monthly`. It takes the place of the price that has it now. */
  readonly key?: string | undefined
  /** In the currency's smallest unit: 1050 is EUR 10.50, and 1050 is XOF 1,050. */
  readonly amount: number
  readonly currency: Currency
  /** Leave it out for a price paid once. */
  readonly interval?: Interval | undefined
  /** Exact amounts for other currencies. Any other currency is converted at the live rate. */
  readonly otherCurrencies?: ReadonlyArray<Money> | undefined
}

export interface NewProduct {
  /** The name your code calls it by, such as `pro`. */
  readonly key?: string | undefined
  readonly name: string
  readonly description?: string | undefined
  readonly imageUrl?: string | undefined
  readonly price: NewPrice
}

export interface SubscriptionQuery extends PageQuery {
  readonly state?: Subscription["state"] | undefined
  readonly productId?: string | undefined
  /** Part of the subscriber's email or of the product's name. */
  readonly search?: string | undefined
}

export interface NewPayout {
  /** In the currency's smallest unit. */
  readonly amount: number
  readonly currency: Currency
  readonly recipient: Recipient
  /** What it is for, 140 characters at most. */
  readonly reason?: string | undefined
}

export interface PayoutQuery extends PageQuery {
  readonly state?: Payout["state"] | undefined
  readonly currency?: Currency | undefined
}

export const productionUrl = "https://zepay.zecreator.com"

const moneyBody = (money: Money) => ({ amount: String(money.amount), currency: money.currency })

const amountProblem = (amounts: ReadonlyArray<number>): ZepayError | undefined => {
  const wrong = amounts.find((amount) => !Number.isSafeInteger(amount) || amount <= 0)
  return wrong === undefined
    ? undefined
    : new ZepayError({
        code: "validation_failed",
        message: `${wrong} is not an amount Zepay can use. Send a whole number of the smallest unit: 1050 for EUR 10.50, 1050 for XOF 1,050.`
      })
}

const pageQuery = (query: PageQuery) => ({ limit: query.limit, cursor: query.cursor })

/**
 * Zepay from your server.
 *
 * ```ts
 * const zepay = new Zepay() // reads ZEPAY_SECRET_KEY
 * const { url } = await zepay.checkout({ product: "pro.monthly", user: { id: "user_123" } })
 * ```
 *
 * Give it your file's type, and your editor completes the names you sell:
 *
 * ```ts
 * import type config from "./zepay.config.ts"
 *
 * const zepay = new Zepay<typeof config>()
 * ```
 *
 * A key that is missing or wrong is reported by the first call, not here, so a
 * build that has no secrets can still load your code.
 */
export class Zepay<Config extends ZepayConfig = ZepayConfig> {
  readonly #connection: Connection
  readonly #secretKey: () => SecretKey

  constructor(options: ZepayOptions = {}) {
    this.#secretKey = () => readSecretKey(options.secretKey)
    this.#connection = new Connection({
      secretKey: this.#secretKey,
      baseUrl: options.baseUrl ?? productionUrl,
      timeout: options.timeout ?? 30_000,
      retries: options.retries ?? 2,
      fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    })
  }

  /** `"test"` or `"live"`, from the key itself. Undefined while there is no usable key. */
  get mode(): Mode | undefined {
    const key = this.#secretKey()
    return key.ok ? key.mode : undefined
  }

  /** Makes a payment page for one of your users. Send them to `url`; it works for a day. */
  readonly checkout = (request: CheckoutRequest<Config>, options: WriteOptions = {}): Promise<Checkout> =>
    this.#connection
      .send(
        {
          method: "POST",
          path: ["checkouts"],
          body: {
            productId: request.product,
            priceId: request.price,
            user: { id: request.user.id, email: request.user.email },
            returnUrl: request.returnTo
          },
          repeatable: true
        },
        options,
        readCheckout
      )
      .then(settle)

  /**
   * What this user can use now, because they bought it or are subscribed.
   *
   * ```ts
   * const access = await zepay.access("user_123")
   * if (access.has("pro")) { … }
   * ```
   */
  readonly access = (userId: string, options: RequestOptions = {}): Promise<Access<ProductName<Config>>> =>
    this.#get(["access", userId], options, readAccess)

  /**
   * Answers Zepay's webhooks. It checks the signature, then calls your handler.
   *
   * ```ts
   * export const POST = zepay.webhooks({
   *   "payment.succeeded": async ({ payment, user }) => { … }
   * })
   * ```
   */
  readonly webhooks = (handlers: WebhookHandlers, options: WebhookOptions = {}): WebhookHandler =>
    webhookHandler(handlers, options)

  readonly payments = {
    get: (id: string, options: RequestOptions = {}): Promise<Payment> =>
      this.#get(["payments", id], options, readPayment),

    /** Newest first. Await it for one page, or `for await` it for every payment. */
    list: (query: PaymentQuery = {}, options: RequestOptions = {}): List<Payment> =>
      this.#list("payments", query, options, readPayment, {
        state: query.state,
        currency: query.currency,
        q: query.search,
        createdAfter: query.createdAfter?.toISOString(),
        createdBefore: query.createdBefore?.toISOString()
      }),

    /** Gives the money back, all of it unless you pass an `amount`. A provider may take a while, so read `state`. */
    refund: (id: string, request: RefundRequest = {}, options: WriteOptions = {}): Promise<Refund> =>
      this.#refund(id, request, options).then(settle)
  }

  readonly products = {
    /** Newest first. Await it for one page, or `for await` it for every product. */
    list: (query: PageQuery = {}, options: RequestOptions = {}): List<Product> =>
      this.#list("products", query, options, readProduct, {}),

    /** Makes a product with its first price, ready to sell. */
    create: (product: NewProduct, options: RequestOptions = {}): Promise<Product> =>
      this.#createProduct(product, options).then(settle),

    /** Adds another way to pay for a product, such as a yearly price. */
    addPrice: (productId: string, price: NewPrice, options: RequestOptions = {}): Promise<Price> =>
      this.#addPrice(productId, price, options).then(settle)
  }

  readonly subscriptions = {
    get: (id: string, options: RequestOptions = {}): Promise<SubscriptionDetail> =>
      this.#get(["subscriptions", id], options, readSubscriptionDetail),

    /** Newest first. Await it for one page, or `for await` it for every subscription. */
    list: (query: SubscriptionQuery = {}, options: RequestOptions = {}): List<Subscription> =>
      this.#list("subscriptions", query, options, readSubscription, {
        state: query.state,
        productId: query.productId,
        q: query.search
      }),

    /** Stops the renewals. The subscriber keeps access until `currentPeriodEnd`. */
    cancel: (id: string, options: WriteOptions = {}): Promise<Subscription> =>
      this.#connection
        .send({ method: "POST", path: ["subscriptions", id, "cancel"], repeatable: true }, options, readSubscription)
        .then(settle)
  }

  readonly payouts = {
    /** Sends money to a mobile money wallet. It often ends later, so read `state` or listen to `payout.succeeded`. */
    create: (payout: NewPayout, options: WriteOptions = {}): Promise<Payout> =>
      this.#createPayout(payout, options).then(settle),

    get: (id: string, options: RequestOptions = {}): Promise<Payout> => this.#get(["payouts", id], options, readPayout),

    /** Newest first. Await it for one page, or `for await` it for every payout. */
    list: (query: PayoutQuery = {}, options: RequestOptions = {}): List<Payout> =>
      this.#list("payouts", query, options, readPayout, { state: query.state, currency: query.currency })
  }

  #get<Value>(path: ReadonlyArray<string>, options: RequestOptions, read: Read<Value>): Promise<Value> {
    return this.#connection.send({ method: "GET", path, repeatable: true }, options, read).then(settle)
  }

  #list<Item>(
    name: string,
    query: PageQuery,
    options: RequestOptions,
    read: Read<Item>,
    filters: { readonly [name: string]: string | undefined }
  ): List<Item> {
    return listOf(query.cursor, (cursor) =>
      this.#connection
        .send<Page<Item>>(
          {
            method: "GET",
            path: [name],
            query: { ...filters, ...pageQuery({ limit: query.limit, cursor }) },
            repeatable: true
          },
          options,
          (fields) => ({
            data: fields.list("data", read),
            hasMore: fields.flag("hasMore"),
            nextCursor: fields.maybeText("nextCursor")
          })
        )
        .then(settle)
    )
  }

  async #refund(id: string, request: RefundRequest, options: WriteOptions): Promise<Result<Refund>> {
    const { amount, reason } = request
    const send = (money?: Money): Promise<Result<Refund>> =>
      this.#connection.send(
        {
          method: "POST",
          path: ["refunds"],
          body: { paymentId: id, amount: money === undefined ? undefined : moneyBody(money), reason },
          repeatable: true
        },
        options,
        readRefund
      )
    if (amount === undefined) {
      return send()
    }
    const problem = amountProblem([amount])
    if (problem !== undefined) {
      return { ok: false, error: problem }
    }
    // The API wants the currency said again, and only the payment knows it for sure.
    const payment = await this.#connection.send(
      { method: "GET", path: ["payments", id], repeatable: true },
      options,
      readPayment
    )
    return payment.ok ? send({ amount, currency: payment.value.currency }) : payment
  }

  async #createProduct(product: NewProduct, options: RequestOptions): Promise<Result<Product>> {
    const { price, key, name, description, imageUrl } = product
    const problem = priceProblem(price)
    if (problem !== undefined) {
      return { ok: false, error: problem }
    }
    const made = await this.#connection.send(
      { method: "POST", path: ["products"], body: { key, name, description, imageUrl }, repeatable: false },
      options,
      readNewProduct
    )
    if (!made.ok) {
      return made
    }
    const priced = await this.#addPrice(made.value.id, price, options)
    return priced.ok
      ? { ok: true, value: { ...made.value, prices: [priced.value] } }
      : { ok: false, error: unpriced(made.value.id, priced.error) }
  }

  async #addPrice(productId: string, price: NewPrice, options: RequestOptions): Promise<Result<Price>> {
    const problem = priceProblem(price)
    if (problem !== undefined) {
      return { ok: false, error: problem }
    }
    return this.#connection.send(
      {
        method: "POST",
        path: ["products", productId, "prices"],
        body: {
          key: price.key,
          type: price.interval === undefined ? "one_time" : "recurring",
          interval: price.interval,
          currencyPrices: [price, ...(price.otherCurrencies ?? [])].map(moneyBody)
        },
        repeatable: false
      },
      options,
      readPrice
    )
  }

  async #createPayout(payout: NewPayout, options: WriteOptions): Promise<Result<Payout>> {
    const problem = amountProblem([payout.amount])
    if (problem !== undefined) {
      return { ok: false, error: problem }
    }
    const { phoneNumber, network, country, name } = payout.recipient
    return this.#connection.send(
      {
        method: "POST",
        path: ["payouts"],
        body: { amount: moneyBody(payout), recipient: { phoneNumber, network, country, name }, reason: payout.reason },
        repeatable: true
      },
      options,
      readPayout
    )
  }
}

const priceProblem = (price: NewPrice): ZepayError | undefined =>
  amountProblem([price.amount, ...(price.otherCurrencies ?? []).map((money) => money.amount)])

const unpriced = (productId: string, error: ZepayError): ZepayError =>
  new ZepayError({
    code: error.code,
    message: `The product ${productId} was made, but its price was not. ${error.message} Then use zepay.products.addPrice("${productId}", …).`,
    status: error.status,
    traceId: error.traceId,
    docUrl: error.docUrl,
    retryable: error.retryable,
    cause: error
  })
