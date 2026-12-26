import type { Connection } from "../http.ts"
import type { Fields } from "../fields.ts"
import type { Mode, Money } from "../models.ts"
import type { Result } from "../result.ts"

export interface Account {
  readonly id: string
  readonly kind: string
  readonly on: boolean
}

export interface StoredPrice {
  readonly id: string
  readonly key: string | undefined
  readonly every: string | undefined
  /** The main currency first. */
  readonly amounts: ReadonlyArray<Money>
}

export interface StoredProduct {
  readonly id: string
  readonly key: string | undefined
  readonly name: string
  readonly description: string | undefined
  readonly active: boolean
  /** The ones on sale. */
  readonly prices: ReadonlyArray<StoredPrice>
}

/** What Zepay has now, in the mode of the key. */
export interface State {
  readonly merchantId: string
  readonly merchantName: string
  readonly mode: Mode
  readonly accounts: ReadonlyArray<Account>
  readonly routing: { readonly optimize: string; readonly maxAttempts: number }
  readonly products: ReadonlyArray<StoredProduct>
}

const readAccount = (fields: Fields): Account => ({
  id: fields.text("id"),
  kind: fields.text("connector"),
  on: fields.text("status") === "enabled"
})

const readAmount = (fields: Fields): Money => {
  const money = fields.child("amount")
  return { amount: money.amount("amount"), currency: money.text("currency") }
}

const readPrice = (fields: Fields): StoredPrice & { readonly active: boolean } => {
  const currency = fields.text("mainCurrency")
  return {
    id: fields.text("id"),
    key: fields.maybeText("key"),
    every: fields.maybeText("interval"),
    amounts: fields.list("currencyPrices", readAmount).toSorted((left, right) => Number(right.currency === currency) - Number(left.currency === currency)),
    active: fields.flag("active")
  }
}

const readProduct = (fields: Fields): StoredProduct => ({
  id: fields.text("id"),
  key: fields.maybeText("key"),
  name: fields.text("name"),
  description: fields.maybeText("description"),
  active: fields.flag("active"),
  prices: fields.list("prices", readPrice).filter((price) => price.active)
})

const everyProduct = async (connection: Connection): Promise<Result<ReadonlyArray<StoredProduct>>> => {
  const products: Array<StoredProduct> = []
  let cursor: string | undefined
  do {
    const page = await connection.send(
      { method: "GET", path: ["products"], query: { limit: 100, cursor }, repeatable: true },
      {},
      (fields) => ({ data: fields.list("data", readProduct), nextCursor: fields.maybeText("nextCursor") })
    )
    if (!page.ok) {
      return page
    }
    products.push(...page.value.data)
    cursor = page.value.nextCursor
  } while (cursor !== undefined)
  return { ok: true, value: products }
}

export const readState = async (connection: Connection): Promise<Result<State>> => {
  const get = <Value>(path: string, read: (fields: Fields) => Value): Promise<Result<Value>> =>
    connection.send({ method: "GET", path: [path], repeatable: true }, {}, read)
  const [merchant, accounts, routing, products] = await Promise.all([
    get("merchant", (fields) => ({ id: fields.text("id"), name: fields.text("name"), mode: fields.text("mode") })),
    get("connector_accounts", (fields) => fields.list("data", readAccount)),
    get("routing", (fields) => ({ optimize: fields.maybeText("optimize") ?? "approval", maxAttempts: fields.count("maxAttempts") })),
    everyProduct(connection)
  ])
  if (!merchant.ok) {
    return merchant
  }
  if (!accounts.ok) {
    return accounts
  }
  if (!routing.ok) {
    return routing
  }
  if (!products.ok) {
    return products
  }
  return {
    ok: true,
    value: {
      merchantId: merchant.value.id,
      merchantName: merchant.value.name,
      mode: merchant.value.mode === "live" ? "live" : "test",
      accounts: accounts.value,
      routing: routing.value,
      products: products.value
    }
  }
}
