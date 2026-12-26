import type { PriceConfig, ProductConfig, ZepayConfig } from "../config.ts"
import type { Mode, Money } from "../models.ts"
import { providers } from "../providers.ts"
import type { Provider, ProviderField } from "../providers.ts"
import type { Account, State, StoredPrice, StoredProduct } from "./state.ts"

export interface WantedPrice {
  readonly key: string
  readonly every: "month" | "year" | undefined
  readonly amounts: ReadonlyArray<Money>
}

interface Keys {
  readonly [field: string]: string
}

export type Step =
  | { readonly _tag: "connect"; readonly provider: Provider; readonly id: string; readonly keys: Keys }
  | { readonly _tag: "keys"; readonly provider: Provider; readonly id: string; readonly keys: Keys; readonly turnOn: boolean }
  | { readonly _tag: "routing"; readonly optimize: string; readonly was: string; readonly maxAttempts: number }
  | {
      readonly _tag: "make_product"
      readonly key: string
      readonly name: string
      readonly description: string | undefined
      readonly prices: ReadonlyArray<WantedPrice>
    }
  | {
      readonly _tag: "change_product"
      readonly id: string
      readonly was: StoredProduct
      readonly name: string | undefined
      readonly description: string | undefined
      readonly turnOn: boolean
    }
  | { readonly _tag: "price"; readonly productId: string; readonly productName: string; readonly price: WantedPrice; readonly was: StoredPrice | undefined }
  | { readonly _tag: "end_price"; readonly productName: string; readonly price: StoredPrice }
  | { readonly _tag: "end_product"; readonly product: StoredProduct }

/** A key the file names and the environment does not have. */
export interface MissingKey {
  readonly provider: Provider
  readonly field: ProviderField
  readonly variable: string
  readonly accountId: string
}

export interface Plan {
  readonly steps: ReadonlyArray<Step>
  readonly missing: ReadonlyArray<MissingKey>
  /** What the file asks for that push leaves alone, and why. */
  readonly notes: ReadonlyArray<string>
}

export interface Surroundings {
  /** The value of an environment variable. Blank counts as not there. */
  readonly read: (variable: string) => string | undefined
  /** The ID a new account gets, the same each time, so its webhook address is known before its keys are. */
  readonly accountId: (kind: string) => string
}

const nothing: Plan = { steps: [], missing: [], notes: [] }

const together = (plans: ReadonlyArray<Plan>): Plan => ({
  steps: plans.flatMap((plan) => plan.steps),
  missing: plans.flatMap((plan) => plan.missing),
  notes: plans.flatMap((plan) => plan.notes)
})

const providerPlan = (provider: Provider, variables: { readonly [field: string]: { readonly env: string } }, accounts: ReadonlyArray<Account>, mode: Mode, around: Surroundings): Plan => {
  if (mode === "test" && !provider.sandbox) {
    return { ...nothing, notes: [`${provider.label} has no sandbox, so it is left out of test. Push it with --live.`] }
  }
  const [account, ...others] = accounts.filter((entry) => entry.kind === provider.kind)
  if (others.length > 0) {
    return { ...nothing, notes: [`You have ${others.length + 1} ${provider.label} accounts, and the file cannot tell them apart. Change their keys in the console.`] }
  }
  const fields = provider.fields.flatMap((field) => {
    const variable = variables[field.name]?.env
    return variable === undefined || (mode === "test" && field.liveOnly) ? [] : [{ field, variable, value: around.read(variable) }]
  })
  const keys: Keys = Object.fromEntries(fields.flatMap(({ field, value }) => (value === undefined ? [] : [[field.name, value]])))
  if (account !== undefined) {
    if (Object.keys(keys).length === 0 && account.on) {
      return { ...nothing, notes: [`${provider.label}'s keys are not set here, so the ones Zepay has stay.`] }
    }
    return { ...nothing, steps: [{ _tag: "keys", provider, id: account.id, keys, turnOn: !account.on }] }
  }
  const id = around.accountId(provider.kind)
  const missing = fields.flatMap(({ field, variable, value }) =>
    value === undefined && !field.optional ? [{ provider, field, variable, accountId: id }] : []
  )
  return missing.length > 0 ? { ...nothing, missing } : { ...nothing, steps: [{ _tag: "connect", provider, id, keys }] }
}

const wantedPrice = (key: string, { every, amounts }: PriceConfig): WantedPrice => ({
  key,
  every,
  amounts: Object.entries(amounts).flatMap(([currency, amount]) => (amount === undefined ? [] : [{ currency, amount }]))
})

const isSamePrice = (stored: StoredPrice, wanted: WantedPrice): boolean =>
  stored.every === wanted.every &&
  stored.amounts[0]?.currency === wanted.amounts[0]?.currency &&
  stored.amounts.length === wanted.amounts.length &&
  wanted.amounts.every(({ currency, amount }) => stored.amounts.some((entry) => entry.currency === currency && entry.amount === amount))

const productPlan = (key: string, wanted: ProductConfig, stored: StoredProduct | undefined): ReadonlyArray<Step> => {
  const name = wanted.name.trim()
  const prices = Object.entries(wanted.prices).map(([priceKey, price]) => wantedPrice(priceKey, price))
  if (stored === undefined) {
    return [{ _tag: "make_product", key, name, description: wanted.description, prices }]
  }
  const renamed = name === stored.name ? undefined : name
  const described = wanted.description === undefined || wanted.description === (stored.description ?? "") ? undefined : wanted.description
  const changed = renamed !== undefined || described !== undefined || !stored.active
  return [
    ...(changed ? [{ _tag: "change_product" as const, id: stored.id, was: stored, name: renamed, description: described, turnOn: !stored.active }] : []),
    ...prices.flatMap((price) => {
      const was = stored.prices.find((entry) => entry.key === price.key)
      return was !== undefined && isSamePrice(was, price) ? [] : [{ _tag: "price" as const, productId: stored.id, productName: name, price, was }]
    }),
    ...stored.prices.flatMap((price) =>
      price.key === undefined || prices.some((entry) => entry.key === price.key) ? [] : [{ _tag: "end_price" as const, productName: name, price }]
    )
  ]
}

const productsPlan = (wanted: ZepayConfig["products"], stored: ReadonlyArray<StoredProduct>): ReadonlyArray<Step> =>
  wanted === undefined
    ? []
    : [
        ...Object.entries(wanted).flatMap(([key, product]) => productPlan(key, product, stored.find((entry) => entry.key === key))),
        ...stored.flatMap((product) =>
          product.key === undefined || !product.active || Object.hasOwn(wanted, product.key) ? [] : [{ _tag: "end_product" as const, product }]
        )
      ]

/** What it takes to make Zepay match the file. Providers go first: when their keys are refused, nothing else has changed. */
export const planOf = (config: ZepayConfig, state: State, around: Surroundings): Plan => {
  const connected = Object.entries(config.providers ?? {}).flatMap(([kind, variables]) => {
    const provider = providers.find((entry) => entry.kind === kind)
    return provider === undefined ? [] : [providerPlan(provider, variables, state.accounts, state.mode, around)]
  })
  const { optimize: was, maxAttempts } = state.routing
  const optimize = config.routing ?? was
  const routing: ReadonlyArray<Step> = optimize === was ? [] : [{ _tag: "routing", optimize, was, maxAttempts }]
  return together([...connected, { ...nothing, steps: [...routing, ...productsPlan(config.products, state.products)] }])
}

/** Sending the same keys again changes nothing a shopper or a merchant can see, so it needs no yes. */
export const needsYes = (step: Step): boolean => step._tag !== "keys" || step.turnOn
