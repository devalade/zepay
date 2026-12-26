import type { CurrencyCode, PaymentId, PaymentIntent } from "@zepay/domain"
import { SubscriptionId } from "@zepay/domain"
import { AttemptId, CheckoutSessionId as CheckoutSessionIdSchema, ConnectorAccountId, MerchantId, PaymentId as PaymentIdSchema, PaymentIntent as PaymentIntentSchema, PriceId, ProductId, Timestamp, TokenId } from "@zepay/domain"
import { PublicQuote } from "@zepay/api-spec"
import type { CheckoutSessionView, CheckoutSummary, SubscriberView } from "@zepay/api-spec"
import { ApiError } from "@zepay/sdk"
import { Effect, Layer, Option, Schema } from "effect"
import { CheckoutGateway } from "../src/api/Gateway.ts"
import { PaymentPageGateway } from "../src/api/PageGateway.ts"
import type { CheckoutGatewayShape } from "../src/api/Gateway.ts"

type EncodedIntent = typeof PaymentIntentSchema.Encoded
type EncodedAttempt = EncodedIntent["attempts"][number]

const decodeIntent = Schema.decodeUnknownSync(PaymentIntentSchema)

const merchantId = Schema.decodeSync(MerchantId)("mer_0BJS07ENW3AHRZ6DMV29GQY5CK")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_08FPX4BJS07ENW3AHRZ6DMV29G")
const at = "2026-11-29T09:12:00.000Z"

const pay = (id: string): PaymentId => Schema.decodeSync(PaymentIdSchema)(id)
const tok = (id: string) => Schema.decodeSync(TokenId)(id)
const att = (id: string) => Schema.decodeSync(AttemptId)(id)

// Fixtures are decoded by the domain schema, so a wrong shape fails the test
// suite and the dev page instead of rendering a half-built payment.
const payment = (
  fields: Omit<EncodedIntent, "merchantId" | "metadata" | "createdAt" | "updatedAt">
): PaymentIntent =>
  decodeIntent({
    merchantId,
    metadata: { order: "A-1042" },
    createdAt: at,
    updatedAt: at,
    ...fields
  })

const amount = { currency: "NGN", amount: "105000" } as const

const attempt = (id: string, intentId: PaymentId, nextAction: NonNullable<EncodedAttempt["nextAction"]>): EncodedAttempt => ({
  id: att(id),
  intentId,
  connectorAccountId,
  result: "pending",
  nextAction,
  createdAt: at,
  updatedAt: at
})

const card = pay("pay_0ENW3AHRZ6DMV29GQY5CKT18FP")
const otp = pay("pay_0MV29GQY5CKT18FPX4BJS07ENW")
const redirect = pay("pay_0PX4BJS07ENW3AHRZ6DMV29GQY")
const mobile = pay("pay_0W3AHRZ6DMV29GQY5CKT18FPX4")

export const fixturePayments = {
  card: payment({
    id: card,
    amount,
    captureMode: "automatic",
    state: "requires_payment_method",
    attempts: [],
    description: "A-1042, two bags of coffee"
  }),
  preset: payment({
    id: pay("pay_0HRZ6DMV29GQY5CKT18FPX4BJS"),
    amount,
    captureMode: "automatic",
    state: "requires_confirmation",
    attempts: [],
    paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "024 555 0101" }
  }),
  otp: payment({
    id: otp,
    amount,
    captureMode: "automatic",
    state: "requires_action",
    paymentMethod: { _tag: "card", token: tok("tok_0GQY5CKT18FPX4BJS07ENW3AHR") },
    attempts: [
      attempt("att_0Z6DMV29GQY5CKT18FPX4BJS07", otp, {
        _tag: "display_otp",
        message: "Your bank sent a 6 digit code to the phone ending 0101."
      })
    ]
  }),
  redirect: payment({
    id: redirect,
    amount,
    captureMode: "automatic",
    state: "requires_action",
    paymentMethod: { _tag: "card", token: tok("tok_0KT18FPX4BJS07ENW3AHRZ6DMV") },
    attempts: [
      attempt("att_05CKT18FPX4BJS07ENW3AHRZ6D", redirect, {
        _tag: "redirect_to_url",
        url: "https://bank.example.com/verify/3ds?state=fixture",
        returnUrl: "http://localhost:5199/?payment=pay_0PX4BJS07ENW3AHRZ6DMV29GQY&returned=1"
      })
    ]
  }),
  mobile: payment({
    id: mobile,
    amount,
    captureMode: "automatic",
    state: "requires_action",
    paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "024 555 0101" },
    attempts: [
      attempt("att_029GQY5CKT18FPX4BJS07ENW3A", mobile, {
        _tag: "await_mobile_confirmation",
        message: "Approve the payment in the MTN Mobile Money prompt on 024 555 0101."
      })
    ]
  }),
  paid: payment({
    id: pay("pay_0Z6DMV29GQY5CKT18FPX4BJS07"),
    amount,
    captureMode: "automatic",
    state: "succeeded",
    attempts: [],
    paymentMethod: { _tag: "card", token: tok("tok_0PX4BJS07ENW3AHRZ6DMV29GQY") }
  })
}

export const decline = new ApiError({
  type: "ConnectorDeclined",
  code: "payment_declined",
  message: "The payment was declined by the connector (insufficient_funds).",
  retryable: false,
  declineCode: Option.some("insufficient_funds"),
  attemptId: Option.none(),
  traceId: "trc_01J8Z3K4M5N6P7Q8R9S0T1V2W",
  docUrl: "https://zepay.dev/docs/errors#payment_declined"
})

export const tokenizedCard = tok("tok_0S07ENW3AHRZ6DMV29GQY5CKT1")

const sessionId = Schema.decodeSync(CheckoutSessionIdSchema)("cs_0BJS07ENW3AHRZ6DMV29GQY5CK")

const checkoutOf = (payment: PaymentIntent, summary: CheckoutSummary): CheckoutSessionView => ({
  session: {
    id: sessionId,
    paymentId: payment.id,
    checkoutUrl: "/checkout/?session=cs_0BJS07ENW3AHRZ6DMV29GQY5CK",
    createdAt: Schema.decodeSync(Timestamp)("2026-11-29T09:12:00.000Z"),
    expiresAt: Schema.decodeSync(Timestamp)("2026-11-29T10:12:00.000Z")
  },
  payment,
  summary
})

const picture = (fill: string, panel: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${fill}"/><rect x="110" y="140" width="580" height="320" rx="22" fill="${panel}"/><rect x="170" y="200" width="300" height="18" rx="9" fill="#f5f3ed" opacity="0.85"/><rect x="170" y="250" width="440" height="14" rx="7" fill="#f5f3ed" opacity="0.6"/><rect x="170" y="290" width="380" height="14" rx="7" fill="#f5f3ed" opacity="0.6"/></svg>`
  )}`

const fixturePictures = [
  picture("#dfe9df", "#2c6b50"),
  picture("#e8e2d4", "#8b6b3a"),
  picture("#dde3ea", "#3a5a7a")
]

const pictureCountOf = (params: URLSearchParams): number | undefined => {
  const raw = params.get("pictures")
  return raw === null ? undefined : Math.max(0, Math.min(4, Number(raw) || 0))
}

export const fixtureDescription =
  "A double-entry ledger that closes the month in minutes. Every sale, refund and payout lands in one place, so your books are ready before your accountant asks for them."

interface SummaryOverrides {
  readonly pictures?: number
  readonly oneTime?: boolean
}

export const summaryWith = (overrides: SummaryOverrides = {}): CheckoutSummary => {
  const images = fixturePictures.slice(0, overrides.pictures ?? fixturePictures.length)
  const cover = images[0]
  const base = {
    sellerName: "Ogunlesi & Sons Trading Company",
    productName: "Ledger for small shops",
    description: fixtureDescription,
    ...(cover === undefined ? { images: [] as ReadonlyArray<string> } : { imageUrl: cover, images }),
    receiptEmail: "ada@example.test",
    consentedToRecurring: true
  }
  return overrides.oneTime === true
    ? base
    : {
        ...base,
        interval: "month",
        renewsAt: Schema.decodeSync(Timestamp)("2026-12-29T09:12:00.000Z"),
        manageUrl: "/s/fixture-subscriber-token"
      }
}

export const fixtureSummary: CheckoutSummary = summaryWith()

const fixtureScenarios = ["card", "decline", "otp", "redirect", "mobile", "preset", "paid"] as const

type FixtureScenario = (typeof fixtureScenarios)[number]

const scenarioOf = (params: URLSearchParams): FixtureScenario => {
  const raw = params.get("scenario")
  const found = fixtureScenarios.find((scenario) => scenario === raw)
  return found ?? "card"
}

const fixturePayment = (scenario: FixtureScenario): PaymentIntent => {
  switch (scenario) {
    case "card":
    case "decline":
      return fixturePayments.card
    case "otp":
      return fixturePayments.otp
    case "redirect":
      return fixturePayments.redirect
    case "mobile":
      return fixturePayments.mobile
    case "preset":
      return fixturePayments.preset
    case "paid":
      return fixturePayments.paid
    default:
      return fixturePayments.card
  }
}

export const fixtureGatewayLayer = (params: URLSearchParams): Layer.Layer<CheckoutGateway> => {
  const scenario = scenarioOf(params)
  const loaded = fixturePayment(scenario)
  const pictures = pictureCountOf(params)
  const summary = summaryWith({
    ...(pictures === undefined ? undefined : { pictures }),
    ...(params.get("plan") === "none" ? { oneTime: true } : undefined)
  })
  const gateway: CheckoutGatewayShape = {
    loadCheckout: () => Effect.succeed(checkoutOf(loaded, summary)),
    refreshPayment: () => Effect.succeed(fixturePayments.paid),
    tokenizeCard: (_session, _card) => Effect.succeed(tokenizedCard),
    confirmPayment: () => (scenario === "decline" ? Effect.fail(decline) : Effect.succeed(fixturePayments.paid))
  }
  return Layer.succeed(CheckoutGateway, gateway)
}

export const fixtureSessionId = "cs_0BJS07ENW3AHRZ6DMV29GQY5CK"

const pageProductId = Schema.decodeSync(ProductId)("prod_01J00000000000000000000001")
const pagePriceId = Schema.decodeSync(PriceId)("price_01J00000000000000000000001")
const pageYearlyPriceId = Schema.decodeSync(PriceId)("price_01J00000000000000000000002")

const pageQuoteOf = (pictures: number | undefined, currency: CurrencyCode): PublicQuote => {
  const images = fixturePictures.slice(0, pictures ?? fixturePictures.length)
  const product = {
    id: pageProductId,
    name: "Ledger for small shops",
    description:
      "A double-entry ledger that closes the month in minutes. Every sale, refund and payout lands in one place, so your books are ready before your accountant asks.",
    ...(images[0] === undefined ? undefined : { imageUrl: images[0] }),
    images
  }
  const ratesAsOf = "2026-11-29T09:12:00.000Z"
  return Schema.decodeSync(PublicQuote)(
    currency === "XOF" || currency === "NGN"
      ? {
        sellerName: "Ogunlesi & Sons Trading Company",
        product,
        currency,
        ratesAsOf,
        methods: ["card", "mobile_money", "bank_transfer"],
        currencies: [
          { currency, source: "set" },
          { currency: "USD", source: "converted" },
          { currency: "EUR", source: "converted" }
        ],
        prices: [
          {
            id: pagePriceId,
            type: "recurring",
            interval: "month",
            amount: { currency, amount: currency === "XOF" ? "8000" : "800000" },
            source: "set"
          },
          {
            id: pageYearlyPriceId,
            type: "recurring",
            interval: "year",
            amount: { currency, amount: currency === "XOF" ? "80000" : "8000000" },
            source: "set"
          }
        ]
      }
      : {
        sellerName: "Ogunlesi & Sons Trading Company",
        product,
        currency: "USD",
        ratesAsOf,
        methods: ["card", "bank_transfer"],
        currencies: [
          { currency: "NGN", source: "set" },
          { currency: "USD", source: "converted" },
          { currency: "EUR", source: "converted" }
        ],
        prices: [
          {
            id: pagePriceId,
            type: "recurring",
            interval: "month",
            amount: { currency: "USD", amount: "499" },
            source: "converted",
            from: { currency: "NGN", amount: "800000" },
            rate: "0.000625",
            rateAsOf: ratesAsOf
          },
          {
            id: pageYearlyPriceId,
            type: "recurring",
            interval: "year",
            amount: { currency: "USD", amount: "4900" },
            source: "converted",
            from: { currency: "NGN", amount: "8000000" },
            rate: "0.000625",
            rateAsOf: ratesAsOf
          }
        ]
      }
  )
}

const fixtureSubscriber: SubscriberView = {
  subscription: {
    id: Schema.decodeSync(SubscriptionId)("sub_01J00000000000000000000001"),
    merchantId,
    productId: Schema.decodeSync(ProductId)("prod_01J00000000000000000000001"),
    priceId: Schema.decodeSync(PriceId)("price_01J00000000000000000000001"),
    subscriberEmail: "ada@example.test",
    state: "past_due",
    amount: { currency: "NGN", amount: 8_000_000n },
    interval: "month",
    anchorAt: Schema.decodeSync(Timestamp)("2026-10-01T00:00:00.000Z"),
    currentPeriodStart: Schema.decodeSync(Timestamp)("2026-11-01T00:00:00.000Z"),
    currentPeriodEnd: Schema.decodeSync(Timestamp)("2026-12-01T00:00:00.000Z"),
    periodIndex: 2,
    cancelAtPeriodEnd: false,
    methodKind: "mobile_money",
    firstPaymentId: pay("pay_0ENW3AHRZ6DMV29GQY5CKT18FP"),
    graceEndsAt: Schema.decodeSync(Timestamp)("2026-12-08T00:00:00.000Z"),
    createdAt: Schema.decodeSync(Timestamp)("2026-10-01T00:00:00.000Z"),
    updatedAt: Schema.decodeSync(Timestamp)("2026-12-01T00:00:00.000Z")
  },
  canPayRenewal: true
}

export const fixturePageGatewayLayer = (
  params: URLSearchParams = new URLSearchParams()
): Layer.Layer<PaymentPageGateway> => {
  const pictures = pictureCountOf(params)
  const summary = summaryWith({
    ...(pictures === undefined ? undefined : { pictures })
  })
  const checkout = checkoutOf(fixturePayments.card, summary)
  const pagePaid: PaymentIntent = {
    ...fixturePayments.paid,
    amount: { currency: "USD", amount: 499n }
  }
  const opened = {
    checkoutUrl: checkout.session.checkoutUrl,
    paymentId: checkout.payment.id,
    sessionId: checkout.session.id
  }
  return Layer.succeed(PaymentPageGateway, {
    loadQuote: (_productId, currency) =>
      Effect.succeed(pageQuoteOf(pictures, currency ?? "USD")),
    openSession: () => Effect.succeed(opened),
    loadSession: () => Effect.succeed(checkoutOf(pagePaid, summary)),
    tokenizeCard: () => Effect.succeed(tokenizedCard),
    confirmPayment: () => Effect.succeed(pagePaid),
    loadSubscription: () => Effect.succeed(fixtureSubscriber),
    cancelSubscription: () =>
      Effect.succeed({
        ...fixtureSubscriber,
        subscription: {
          ...fixtureSubscriber.subscription,
          state: "canceling",
          cancelAtPeriodEnd: true
        },
        canPayRenewal: false
      }),
    startRenewal: () => Effect.succeed(opened)
  })
}
