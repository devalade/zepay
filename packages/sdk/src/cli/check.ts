import type { ZepayConfig } from "../config.ts"
import { isObject, parseJson } from "../fields.ts"
import type { Json } from "../fields.ts"
import { providers } from "../providers.ts"
import { isName } from "./names.ts"

type Parsed = Extract<Json, { readonly [name: string]: Json }>

/** What the file exported, as plain data. A bigint becomes text, which no field takes. */
const plain = (value: unknown): Json | undefined =>
  parseJson(JSON.stringify(value, (_name, inside: unknown) => (typeof inside === "bigint" ? String(inside) : inside)) ?? "")

const nameRule = "use 1 to 40 lowercase letters, digits and single hyphens, such as pro-yearly"

const unknownIn = (bag: Parsed, known: ReadonlyArray<string>, path: string): ReadonlyArray<string> =>
  Object.keys(bag).flatMap((name) => (known.includes(name) ? [] : [`${path}${name} is not something Zepay knows. It can be: ${known.join(", ")}.`]))

const variableProblems = (value: Json | undefined, path: string): ReadonlyArray<string> =>
  isObject(value) && typeof value["env"] === "string" && value["env"].trim() !== ""
    ? []
    : [`${path} must be env("NAME"). Keep the key itself in your environment, not in this file.`]

const providerProblems = (value: Json | undefined): ReadonlyArray<string> => {
  if (value === undefined) {
    return []
  }
  if (!isObject(value)) {
    return ["providers must be an object, such as { fedapay: { … } }."]
  }
  return Object.entries(value).flatMap(([kind, keys]) => {
    const provider = providers.find((entry) => entry.kind === kind)
    if (provider === undefined) {
      return [`providers.${kind} is not a provider Zepay has. It can be: ${providers.map((entry) => entry.kind).join(", ")}.`]
    }
    const path = `providers.${kind}`
    if (!isObject(keys)) {
      return [`${path} must be an object with its keys.`]
    }
    const missing = provider.fields.flatMap((field) =>
      field.optional || keys[field.name] !== undefined
        ? []
        : [`${path}.${field.name} is missing (${field.label}${field.liveOnly ? ", used in live only" : ""}).`]
    )
    const given = Object.entries(keys).filter(([name]) => provider.fields.some((field) => field.name === name))
    return [
      ...unknownIn(keys, provider.fields.map((field) => field.name), `${path}.`),
      ...missing,
      ...given.flatMap(([name, variable]) => (variable === undefined ? [] : variableProblems(variable, `${path}.${name}`)))
    ]
  })
}

const amountProblems = (value: Json | undefined, path: string): ReadonlyArray<string> => {
  if (!isObject(value) || Object.keys(value).length === 0) {
    return [`${path}.amounts must have at least one, such as { XOF: 5000 }.`]
  }
  return Object.entries(value).flatMap(([currency, amount]) => {
    if (!/^[A-Z]{3}$/u.test(currency)) {
      return [`${path}.amounts.${currency} is not a currency code, such as XOF.`]
    }
    return typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0
      ? []
      : [`${path}.amounts.${currency} must be a whole number of the smallest unit: 1050 for EUR 10.50, 1050 for XOF 1,050.`]
  })
}

const priceProblems = (value: Json | undefined, path: string): ReadonlyArray<string> => {
  if (!isObject(value)) {
    return [`${path} must be an object, such as { amounts: { XOF: 5000 } }.`]
  }
  const { every } = value
  return [
    ...unknownIn(value, ["every", "amounts"], `${path}.`),
    ...(every === undefined || every === "month" || every === "year" ? [] : [`${path}.every must be "month" or "year". Leave it out for a price paid once.`]),
    ...amountProblems(value["amounts"], path)
  ]
}

const productProblems = (value: Json | undefined, path: string): ReadonlyArray<string> => {
  if (!isObject(value)) {
    return [`${path} must be an object with a name and prices.`]
  }
  const { name, description, prices } = value
  const priced = isObject(prices) ? Object.entries(prices) : []
  return [
    ...unknownIn(value, ["name", "description", "prices"], `${path}.`),
    ...(typeof name === "string" && name.trim() !== "" ? [] : [`${path}.name is missing. Shoppers see it when they pay.`]),
    ...(description === undefined || typeof description === "string" ? [] : [`${path}.description must be text.`]),
    ...(priced.length === 0 ? [`${path}.prices must have at least one, such as { monthly: { every: "month", amounts: { XOF: 5000 } } }.`] : []),
    ...priced.flatMap(([key, price]) => [
      ...(isName(key) ? [] : [`${path}.prices.${key} cannot be a name: ${nameRule}.`]),
      ...priceProblems(price, `${path}.prices.${key}`)
    ])
  ]
}

const productsProblems = (value: Json | undefined): ReadonlyArray<string> => {
  if (value === undefined) {
    return []
  }
  if (!isObject(value)) {
    return ["products must be an object, such as { pro: { … } }."]
  }
  return Object.entries(value).flatMap(([key, product]) => [
    ...(isName(key) ? [] : [`products.${key} cannot be a name: ${nameRule}.`]),
    ...productProblems(product, `products.${key}`)
  ])
}

const problemsIn = (value: Json | undefined): ReadonlyArray<string> => {
  if (!isObject(value)) {
    return ["It must end with: export default defineConfig({ … })"]
  }
  const { routing } = value
  return [
    ...unknownIn(value, ["providers", "routing", "products"], ""),
    ...providerProblems(value["providers"]),
    ...(routing === undefined || routing === "approval" || routing === "balanced" ? [] : ['routing must be "approval" or "balanced".']),
    ...productsProblems(value["products"])
  ]
}

const isConfig = (value: unknown): value is ZepayConfig => problemsIn(plain(value)).length === 0

export type Checked =
  | { readonly ok: true; readonly config: ZepayConfig }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> }

/** The file may be plain JavaScript, so everything in it is checked here and not only in the editor. */
export const checkConfig = (value: unknown): Checked =>
  isConfig(value) ? { ok: true, config: value } : { ok: false, problems: problemsIn(plain(value)) }
