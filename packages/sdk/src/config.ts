import type { KnownCurrency } from "./models.ts"
import type { ProviderKeys } from "./providers.ts"

/** The name of an environment variable. The value stays out of the file. */
export interface Variable {
  readonly env: string
}

export interface PriceConfig {
  /** How often it is paid. Leave it out for a price paid once. */
  readonly every?: "month" | "year" | undefined
  /**
   * In each currency's smallest unit: `EUR: 1050` is EUR 10.50, and `XOF: 1050` is XOF 1,050. The first
   * one is the main currency. Anywhere else, the shopper sees it converted at the live rate.
   */
  readonly amounts: { readonly [currency in KnownCurrency]?: number }
}

/** Prices whose names are not known to the editor. */
export interface AnyPrices {
  readonly [name: string]: PriceConfig
}

/** Products whose names are not known to the editor. */
export interface AnyProducts {
  readonly [name: string]: AnyPrices
}

export interface ProductConfig<Prices = AnyPrices> {
  readonly name: string
  readonly description?: string | undefined
  /** Each under the name your code uses: `monthly` in `pro` is sold as `pro.monthly`. */
  readonly prices: { readonly [Name in keyof Prices]: PriceConfig }
}

export interface ZepayConfig<Names = AnyProducts> {
  /** The providers you have an account with. Zepay chooses between them for each payment. */
  readonly providers?: ProviderKeys | undefined
  /** What Zepay looks for when it chooses: the best chance of approval, or approval and fees together. */
  readonly routing?: "approval" | "balanced" | undefined
  /** Each under the name your code uses. */
  readonly products?: { readonly [Name in keyof Names]: ProductConfig<Names[Name]> } | undefined
}

/** What you sell and which providers you use. `npx zepay push` makes Zepay match it. */
export const defineConfig = <const Names = AnyProducts>(config: ZepayConfig<Names>): ZepayConfig<Names> => config

type Products<Config extends ZepayConfig> = NonNullable<Config["products"]>

type PricesOf<Product> = Product extends { readonly prices: infer Prices } ? keyof Prices & string : never

/** A product in your file, such as `pro`, or a product's ID. */
export type ProductName<Config extends ZepayConfig = ZepayConfig> = (keyof Products<Config> & string) | `prod_${string}`

/** A price in your file by its own name, such as `monthly`, or a price's ID. */
export type PriceName<Config extends ZepayConfig = ZepayConfig> =
  | { [Name in keyof Products<Config>]: PricesOf<Products<Config>[Name]> }[keyof Products<Config>]
  | `price_${string}`

/** All that `checkout` can sell: `pro.monthly`, `pro` to let the shopper choose the price, or a product's ID. */
export type SoldName<Config extends ZepayConfig = ZepayConfig> =
  | { [Name in keyof Products<Config> & string]: `${Name}.${PricesOf<Products<Config>[Name]>}` }[keyof Products<Config> & string]
  | ProductName<Config>

/** Reads a secret from the environment when you push, so the file never holds one. */
export const env = (name: string): Variable => ({ env: name })
