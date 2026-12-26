import type { Money } from "../models.ts"
import type { MissingKey, Plan, Step, WantedPrice } from "./plan.ts"
import type { StoredPrice } from "./state.ts"

/** `EUR 10.50`, from the smallest unit. */
export const moneyWords = ({ currency, amount }: Money): string => {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code" })
  const { maximumFractionDigits: digits = 2 } = format.resolvedOptions()
  const plain = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${currency} ${plain.format(amount / 10 ** digits)}`
}

export const listWords = (words: ReadonlyArray<string>): string => {
  const last = words.at(-1) ?? ""
  return words.length < 2 ? last : `${words.slice(0, -1).join(", ")} and ${last}`
}

const everyWords = (every: string | undefined): string => (every === undefined ? "once" : `each ${every}`)

const priceWords = (price: WantedPrice | StoredPrice): string => `${listWords(price.amounts.map(moneyWords))} ${everyWords(price.every)}`

type Mark = "+" | "~" | "-" | "·"

export interface Line {
  readonly mark: Mark
  readonly text: string
}

const goalWords = (optimize: string): string => (optimize === "balanced" ? "approval and fees together" : "the best chance of approval")

/** What a step does, in the words shown before it happens. */
export const linesOf = (step: Step): ReadonlyArray<Line> => {
  switch (step._tag) {
    case "connect":
      return [{ mark: "+", text: `Connect ${step.provider.label}` }]
    case "keys":
      return [
        ...(step.turnOn ? [{ mark: "~" as const, text: `Turn ${step.provider.label} on` }] : []),
        ...(Object.keys(step.keys).length === 0 ? [] : [{ mark: "·" as const, text: `${step.provider.label}: check its keys and save them again` }])
      ]
    case "routing":
      return [{ mark: "~", text: `Choose providers for ${goalWords(step.optimize)} (it was ${goalWords(step.was)})` }]
    case "make_product":
      return [
        { mark: "+", text: `Sell ${step.name}` },
        ...step.prices.map((price) => ({ mark: "+" as const, text: `  ${step.key}.${price.key}: ${priceWords(price)}` }))
      ]
    case "change_product":
      return [
        ...(step.turnOn ? [{ mark: "~" as const, text: `Sell ${step.was.name} again` }] : []),
        ...(step.name === undefined ? [] : [{ mark: "~" as const, text: `Rename ${step.was.name} to ${step.name}` }]),
        ...(step.description === undefined ? [] : [{ mark: "~" as const, text: `Change the description of ${step.name ?? step.was.name}` }])
      ]
    case "price":
      return [
        step.was === undefined
          ? { mark: "+", text: `${step.productName}, ${step.price.key}: ${priceWords(step.price)}` }
          : {
              mark: "~",
              text: `${step.productName}, ${step.price.key}: ${priceWords(step.price)} (it was ${priceWords(step.was)}${step.was.every === undefined ? "" : "; subscribers keep that"})`
            }
      ]
    case "end_price":
      return [{ mark: "-", text: `Stop selling ${step.productName}, ${step.price.key ?? step.price.id}: ${priceWords(step.price)}` }]
    case "end_product":
      return [{ mark: "-", text: `Stop selling ${step.product.name}` }]
  }
}

export const planWords = ({ steps, notes }: Plan): ReadonlyArray<Line> => [...steps.flatMap(linesOf), ...notes.map((text): Line => ({ mark: "·", text }))]

export const webhookAddress = (baseUrl: string, kind: string, accountId: string): string => `${baseUrl.replace(/\/+$/u, "")}/webhooks/${kind}/${accountId}`

export const missingWords = (missing: ReadonlyArray<MissingKey>, baseUrl: string, keysFile: string): ReadonlyArray<string> => {
  const width = Math.max(...missing.map(({ variable }) => variable.length))
  const askers = new Map(missing.flatMap(({ provider, accountId }) => (provider.news ? [[provider, accountId] as const] : [])))
  return [
    "These are not set yet:",
    "",
    ...missing.map(({ variable, provider, field }) => `  ${variable.padEnd(width)}  ${provider.label}, ${field.label}${field.hint === undefined ? "" : `. ${field.hint}`}`),
    "",
    `Put them in ${keysFile}, then push again.`,
    ...[...askers].flatMap(([provider, accountId]) => [
      "",
      `${provider.label} gives you the webhook key once you add this webhook address in their dashboard:`,
      `  ${webhookAddress(baseUrl, provider.kind, accountId)}`
    ])
  ]
}
