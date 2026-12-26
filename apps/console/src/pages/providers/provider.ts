import type { ConnectorAccount, PaymentMethodKind } from "@zepay/api-spec"
import { credentialFieldsOf, definitions, missingFieldsOf } from "@zepay/connectors"
import type { ConnectorDefinition } from "@zepay/connectors"
import { formatMoney, IdGenerator } from "@zepay/domain"
import type { ConnectorAccountId, FeeSchedule } from "@zepay/domain"
import { Effect } from "effect"
import { place } from "#app/place.ts"

export const everyDefinition: ReadonlyArray<ConnectorDefinition> = definitions

const methodWords = {
  card: "cards",
  mobile_money: "mobile money",
  bank_transfer: "bank transfers",
  wallet_redirect: "wallets"
} as const satisfies Record<PaymentMethodKind, string>

const upper = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`

/** `Cards and mobile money`. */
export const takesOf = ({ capabilities }: ConnectorDefinition): string => {
  const words = capabilities.methods.map((method) => methodWords[method])
  const last = words.at(-1)
  return upper(words.length < 2 || last === undefined ? words.join("") : `${words.slice(0, -1).join(", ")} and ${last}`)
}

export const worksIn = ({ capabilities }: ConnectorDefinition, country: string): boolean => capabilities.countries.some((entry) => entry === country)

/** Providers for the merchant's own country first, then the rest by name. The simulator closes the list. */
export const choicesFor = (country: string, live: boolean): ReadonlyArray<ConnectorDefinition> =>
  everyDefinition
    .filter((definition) => !(live && definition.kind === "simulator"))
    .toSorted(
      (left, right) =>
        Number(left.kind === "simulator") - Number(right.kind === "simulator") ||
        Number(worksIn(right, country)) - Number(worksIn(left, country)) ||
        left.label.localeCompare(right.label)
    )

/** An account's id is picked before it exists, because its webhook address holds it. */
export const newAccountId = (): ConnectorAccountId =>
  Effect.runSync(Effect.flatMap(IdGenerator, (ids) => ids.connectorAccountId()).pipe(Effect.provide(IdGenerator.layer)))

export const webhookAddressOf = (kind: string, id: ConnectorAccountId): string => `${place.baseUrl}/webhooks/${kind}/${id}`

/** Whether the provider tells us about payments, and so needs our address. */
export const sendsNews = ({ capabilities }: ConnectorDefinition): boolean => capabilities.webhook !== "none"

export type Typed = Readonly<Record<string, string>>

/** What is typed, plus the sandbox's host for sandbox keys. */
export const credentialsOf = (definition: ConnectorDefinition, typed: Typed, sandbox: boolean) => ({
  ...Object.fromEntries(
    credentialFieldsOf(definition).flatMap((field) => {
      const value = (typed[field.name] ?? "").trim()
      return value === "" || (sandbox && field.liveOnly === true) ? [] : [[field.name, value]]
    })
  ),
  ...(sandbox && definition.sandboxBaseUrl !== undefined ? { baseUrl: definition.sandboxBaseUrl } : undefined)
})

export type Problems = Readonly<Record<string, string>>

/** What is wrong with the values that were typed, by field. */
const wrongOf = (definition: ConnectorDefinition, credentials: Typed): Problems =>
  Object.fromEntries(
    credentialFieldsOf(definition).flatMap((field) => {
      const value = credentials[field.name]
      const problem = value === undefined ? undefined : field.problemOf?.(value)
      return problem === undefined ? [] : [[field.name, problem]]
    })
  )

const missingWords = (label: string): string => `Paste the ${label}.`

/** What stops these keys from being sent for a new account. */
export const problemsOf = (definition: ConnectorDefinition, credentials: Typed) => ({
  ...Object.fromEntries(missingFieldsOf(definition, credentials).map((field) => [field.name, missingWords(field.label)])),
  ...wrongOf(definition, credentials)
})

/** The same for keys pasted over old ones. Moving between sandbox and live takes new secrets; anything else may stay. */
export const replaceProblemsOf = (definition: ConnectorDefinition, credentials: Typed, moved: boolean) => ({
  ...(moved
    ? Object.fromEntries(
        missingFieldsOf(definition, credentials).flatMap((field) => (field.secret || field.liveOnly === true ? [[field.name, missingWords(field.label)]] : []))
      )
    : undefined),
  ...wrongOf(definition, credentials)
})

const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })

/** `1.5% + NGN 100.00, at most NGN 2,000.00`. */
export const feeWords = (fee: FeeSchedule | undefined): string => {
  if (fee === undefined || (fee.basisPoints === 0 && fee.fixed.length === 0)) {
    return "Not set"
  }
  const [cap] = fee.cap
  const parts = [...(fee.basisPoints === 0 ? [] : [`${percent.format(fee.basisPoints / 100)}%`]), ...fee.fixed.flatMap((entry) => (entry.amount === 0n ? [] : [formatMoney(entry)]))]
  return `${parts.join(" + ")}${cap === undefined ? "" : `, at most ${formatMoney(cap)}`}`
}

export const isOn = (account: ConnectorAccount): boolean => account.status === "enabled"
