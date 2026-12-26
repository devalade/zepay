import type { Money } from "../models.ts"
import { providers } from "../providers.ts"
import type { Provider } from "../providers.ts"
import { freeName, nameFrom, variableOf } from "./names.ts"
import type { State, StoredPrice, StoredProduct } from "./state.ts"

export interface FilePrice {
  readonly key: string
  readonly every: string | undefined
  readonly amounts: ReadonlyArray<Money>
}

export interface FileProduct {
  readonly key: string
  readonly name: string
  readonly description: string | undefined
  readonly prices: ReadonlyArray<FilePrice>
}

export interface FileParts {
  readonly providers: ReadonlyArray<Provider>
  readonly routing: string
  readonly products: ReadonlyArray<FileProduct>
}

const nameText = (name: string): string => (/^[a-z][a-z0-9]*$/u.test(name) ? name : JSON.stringify(name))

const block = (open: string, inside: ReadonlyArray<string>, close: string): ReadonlyArray<string> => [open, ...inside.map((line) => `  ${line}`), close]

/** Puts a comma after every entry but the last. */
const entries = (blocks: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> =>
  blocks.flatMap((lines, index) => (index === blocks.length - 1 ? lines : [...lines.slice(0, -1), `${lines.at(-1) ?? ""},`]))

const providerText = (provider: Provider): ReadonlyArray<string> =>
  block(
    `${nameText(provider.kind)}: {`,
    entries(provider.fields.map((field) => [`${field.name}: env("${variableOf(provider, field)}")`])),
    "}"
  )

const priceText = ({ key, every, amounts }: FilePrice): ReadonlyArray<string> => {
  const each = every === undefined ? "" : `every: ${JSON.stringify(every)}, `
  return [`${nameText(key)}: { ${each}amounts: { ${amounts.map(({ currency, amount }) => `${currency}: ${amount}`).join(", ")} } }`]
}

const productText = ({ key, name, description, prices }: FileProduct): ReadonlyArray<string> =>
  block(
    `${nameText(key)}: {`,
    entries([
      [`name: ${JSON.stringify(name)}`],
      ...(description === undefined || description === "" ? [] : [[`description: ${JSON.stringify(description)}`]]),
      block("prices: {", entries(prices.map(priceText)), "}")
    ]),
    "}"
  )

export const fileText = ({ providers: chosen, routing, products }: FileParts): string => {
  const parts = [
    ...(chosen.length === 0 ? [] : [block("providers: {", entries(chosen.map(providerText)), "}")]),
    [`routing: ${JSON.stringify(routing)}`],
    ...(products.length === 0 ? [] : [block("products: {", entries(products.map(productText)), "}")])
  ]
  return [
    `import { defineConfig${chosen.length === 0 ? "" : ", env"} } from "@zepay/sdk"`,
    "",
    ...(products.length === 0 ? [] : ["// Amounts are in the currency's smallest unit: 1050 is EUR 10.50, and 1050 is XOF 1,050."]),
    ...block("export default defineConfig({", entries(parts), "})"),
    ""
  ].join("\n")
}

/** A new key for a product or price that has none. */
export interface Naming {
  readonly path: readonly ["products" | "prices", string]
  readonly key: string
}

const plainPriceName = (price: StoredPrice): string => {
  if (price.every === undefined) {
    return "once"
  }
  return price.every === "year" ? "yearly" : "monthly"
}

const keysIn = (items: ReadonlyArray<{ readonly key: string | undefined }>): Set<string> => new Set(items.flatMap(({ key }) => (key === undefined ? [] : [key])))

const named = <Item extends { readonly key: string | undefined }>(items: ReadonlyArray<Item>, nameOf: (item: Item) => string): ReadonlyArray<{ readonly item: Item; readonly key: string }> => {
  const taken = keysIn(items)
  return items.map((item) => {
    const key = item.key ?? freeName(nameOf(item), taken)
    taken.add(key)
    return { item, key }
  })
}

const productOf = ({ item, key }: { readonly item: StoredProduct; readonly key: string }) => {
  const prices = named(item.prices, plainPriceName)
  const product: FileProduct = {
    key,
    name: item.name,
    description: item.description,
    prices: prices.map(({ item: price, key: priceKey }) => ({
      key: priceKey,
      every: price.every,
      amounts: price.amounts
    }))
  }
  const namings: ReadonlyArray<Naming> = [
    ...(item.key === undefined ? [{ path: ["products", item.id] as const, key }] : []),
    ...prices.flatMap(({ item: price, key: priceKey }) => (price.key === undefined ? [{ path: ["prices", price.id] as const, key: priceKey }] : []))
  ]
  return { product, namings }
}

export interface Pulled {
  readonly parts: FileParts
  readonly namings: ReadonlyArray<Naming>
}

/** The file that says what Zepay has now, and the names its products need for a push to find them again. */
export const pulledFrom = ({ accounts, routing, products }: State): Pulled => {
  // A name an archived product holds is taken too, so all of them are named and only those on sale are kept.
  const onSale = named(products, (product) => nameFrom(product.name))
    .filter(({ item }) => item.active && item.prices.length > 0)
    .map(productOf)
  return {
    parts: {
      providers: providers.filter(({ kind }) => accounts.filter((account) => account.kind === kind).length === 1 && accounts.some((account) => account.kind === kind && account.on)),
      routing: routing.optimize,
      products: onSale.map(({ product }) => product)
    },
    namings: onSale.flatMap(({ namings }) => namings)
  }
}
