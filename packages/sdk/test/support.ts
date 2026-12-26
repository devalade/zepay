import { parseJson } from "../src/fields.ts"
import type { Json } from "../src/fields.ts"
import { Zepay, isZepayError } from "../src/public.ts"
import type { ZepayError, ZepayOptions } from "../src/public.ts"

export const key = `sk_test_${"0123456789abcdef".repeat(4)}`

export interface Sent {
  readonly method: string
  readonly url: string
  readonly idempotencyKey: string | null
  readonly authorization: string | null
  readonly body: Json | undefined
}

/** An answer from the API, or a connection that broke before one came. */
export type Answer = Response | { readonly lost: TypeError }

export const lost = { lost: new TypeError("fetch failed") }

const deliver = (answer: Answer | undefined): Promise<Response> => {
  if (answer === undefined) {
    return Promise.reject(new Error("the test gave no answer for this call"))
  }
  return "lost" in answer ? Promise.reject(answer.lost) : Promise.resolve(answer)
}

export const json = (body: unknown, status = 200, headers: Readonly<Record<string, string>> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

export const refusal = (code: string, status: number, more: Readonly<Record<string, string | boolean>> = {}): Response =>
  json(
    {
      error: {
        type: "Any",
        code,
        message: "It did not work.",
        retryable: false,
        trace_id: "trace_1",
        doc_url: `https://zepay.zecreator.com/docs/errors#${code}`,
        ...more
      }
    },
    status
  )

/** A Zepay whose API gives these answers in order, and what it was asked. */
export const zepayWith = (answers: ReadonlyArray<Answer>, options: ZepayOptions = {}) => {
  const sent: Array<Sent> = []
  const waiting = [...answers]
  const zepay = new Zepay({
    secretKey: key,
    fetch: async (input, init) => {
      const request = new Request(input, init)
      sent.push({
        method: request.method,
        url: request.url,
        idempotencyKey: request.headers.get("idempotency-key"),
        authorization: request.headers.get("authorization"),
        body: parseJson(await request.text())
      })
      return deliver(waiting.shift())
    },
    ...options
  })
  return { zepay, sent }
}

const itWorked = (): Promise<never> => Promise.reject(new Error("the call was expected to fail"))

const zepayErrorOf = (error: unknown): Promise<ZepayError> =>
  isZepayError(error) ? Promise.resolve(error) : Promise.reject(new Error("not a ZepayError", { cause: error }))

export const failureOf = (call: Promise<unknown>): Promise<ZepayError> =>
  call.then(
    itWorked,
    zepayErrorOf
  )

export const id = (prefix: string): string => `${prefix}_01ARZ3NDEKTSV4RRFFQ69G5FAV`

export const at = "2026-01-01T00:00:00.000Z"

export const paymentBody = {
  id: id("pay"),
  merchantId: id("mer"),
  amount: { currency: "XOF", amount: "5000" },
  captureMode: "automatic",
  state: "succeeded",
  paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2290100000000" },
  attempts: [],
  metadata: { user_id: "user_123", subscriber_email: "awa@boutique.example", product_id: id("prod"), subscription_id: "" },
  createdAt: at,
  updatedAt: at
}

export const refundBody = {
  id: id("ref"),
  intentId: id("pay"),
  amount: { currency: "XOF", amount: "500" },
  state: "succeeded",
  createdAt: at,
  updatedAt: at
}

export const priceBody = {
  id: id("price"),
  productId: id("prod"),
  type: "recurring",
  interval: "month",
  mainCurrency: "XOF",
  convertOtherCurrencies: true,
  active: true,
  currencyPrices: [
    { priceId: id("price"), amount: { currency: "EUR", amount: "1050" } },
    { priceId: id("price"), amount: { currency: "XOF", amount: "5000" } }
  ],
  createdAt: at,
  updatedAt: at
}

export const productBody = {
  id: id("prod"),
  merchantId: id("mer"),
  name: "Ledger",
  active: true,
  createdAt: at,
  updatedAt: at
}

export const subscriptionBody = {
  id: id("sub"),
  merchantId: id("mer"),
  productId: id("prod"),
  priceId: id("price"),
  subscriberEmail: "awa@boutique.example",
  state: "active",
  amount: { currency: "XOF", amount: "5000" },
  interval: "month",
  anchorAt: at,
  currentPeriodStart: at,
  currentPeriodEnd: "2026-02-01T00:00:00.000Z",
  periodIndex: 0,
  cancelAtPeriodEnd: false,
  methodKind: "mobile_money",
  createdAt: at,
  updatedAt: at
}

export const payoutBody = {
  id: id("po"),
  merchantId: id("mer"),
  amount: { currency: "XOF", amount: "2500" },
  recipient: { phoneNumber: "+2290100000000", network: "mtn", country: "BJ" },
  state: "processing",
  attempts: [],
  createdAt: at,
  updatedAt: at
}
