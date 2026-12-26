import type { Currency } from "./models.ts"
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
  readonly amounts: { readonly [currency in Currency]?: number }
}

export interface ProductConfig {
  readonly name: string
  readonly description?: string | undefined
  /** Each under the name your code uses: `monthly` in `pro` is sold as `pro.monthly`. */
  readonly prices: { readonly [key: string]: PriceConfig }
}

export interface ZepayConfig {
  /** The providers you have an account with. Zepay chooses between them for each payment. */
  readonly providers?: ProviderKeys | undefined
  /** What Zepay looks for when it chooses: the best chance of approval, or approval and fees together. */
  readonly routing?: "approval" | "balanced" | undefined
  /** Each under the name your code uses. */
  readonly products?: { readonly [key: string]: ProductConfig } | undefined
}

/** What you sell and which providers you use. `npx zepay push` makes Zepay match it. */
export const defineConfig = (config: ZepayConfig): ZepayConfig => config

/** Reads a secret from the environment when you push, so the file never holds one. */
export const env = (name: string): Variable => ({ env: name })
