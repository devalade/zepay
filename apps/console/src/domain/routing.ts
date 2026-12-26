import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { paymentMethodKinds } from "@zepay/api-spec"
import type { PaymentMethodKind } from "@zepay/api-spec"
import { definitionOf } from "@zepay/connectors"

export interface ConnectorRow {
  readonly id: string
  readonly connector: string
  readonly label?: string | undefined
  readonly status: "enabled" | "disabled"
}

export interface AnalyticsRow {
  readonly connectorAccountId: string
  readonly authorizationRate: number
  readonly payments: number
}

export interface RoutingAccount {
  readonly id: string
  readonly connector: string
  readonly name: string
  readonly enabled: boolean
  readonly rate: number | undefined
  readonly payments: number
  readonly methods: ReadonlyArray<PaymentMethodKind>
  readonly currencies: ReadonlyArray<CurrencyCode>
  readonly countries: ReadonlyArray<string>
  readonly simulator: boolean
}

export interface RoutingPair {
  readonly currency: CurrencyCode
  readonly method: PaymentMethodKind
}

export interface RoutingSelection {
  readonly currency: CurrencyCode
  readonly method: PaymentMethodKind
  readonly country: string
}

export interface RoutingWanted {
  readonly currency: CurrencyCode | null
  readonly method: PaymentMethodKind | null
  readonly country: string | null
}

export interface RecentPair {
  readonly currency: CurrencyCode
  readonly method: PaymentMethodKind | undefined
}

export const routingAccountsOf = (
  accounts: ReadonlyArray<ConnectorRow>,
  byConnector: ReadonlyArray<AnalyticsRow>
): ReadonlyArray<RoutingAccount> => {
  const analytics = new Map(byConnector.map((row) => [row.connectorAccountId, row]))
  const rows: Array<RoutingAccount> = []
  for (const account of accounts) {
    const definition = definitionOf(account.connector)
    if (definition === undefined) {
      continue
    }
    const row = analytics.get(account.id)
    rows.push({
      id: account.id,
      connector: account.connector,
      name: account.label ?? definition.label,
      enabled: account.status === "enabled",
      rate: row?.authorizationRate,
      payments: row?.payments ?? 0,
      methods: definition.capabilities.methods,
      currencies: definition.capabilities.currencies,
      countries: definition.capabilities.countries,
      simulator: account.connector === "simulator"
    })
  }
  return rows
}

const countedOf = (accounts: ReadonlyArray<RoutingAccount>): ReadonlyArray<RoutingAccount> =>
  accounts.some((account) => !account.simulator) ? accounts.filter((account) => !account.simulator) : accounts

const pairRank = (pair: RoutingPair): number =>
  currencyCodes.indexOf(pair.currency) * paymentMethodKinds.length +
  paymentMethodKinds.indexOf(pair.method)

/**
 * What the merchant can ask about. The simulator takes everything, so it only
 * counts when there is no real provider beside it.
 */
export const routingPairsOf = (
  accounts: ReadonlyArray<RoutingAccount>
): ReadonlyArray<RoutingPair> => {
  const pairs = new Map<string, RoutingPair>()
  for (const account of countedOf(accounts)) {
    for (const currency of account.currencies) {
      for (const method of account.methods) {
        pairs.set(`${currency}|${method}`, { currency, method })
      }
    }
  }
  return [...pairs.values()].toSorted((left, right) => pairRank(left) - pairRank(right))
}

export const currenciesOf = (
  pairs: ReadonlyArray<RoutingPair>,
  method: PaymentMethodKind | null
): ReadonlyArray<CurrencyCode> => {
  const currencies: Array<CurrencyCode> = []
  for (const pair of pairs) {
    if (method !== null && pair.method !== method) {
      continue
    }
    if (!currencies.includes(pair.currency)) {
      currencies.push(pair.currency)
    }
  }
  return currencies
}

export const methodsOf = (
  pairs: ReadonlyArray<RoutingPair>,
  currency: CurrencyCode | null
): ReadonlyArray<PaymentMethodKind> => {
  const methods: Array<PaymentMethodKind> = []
  for (const pair of pairs) {
    if (currency !== null && pair.currency !== currency) {
      continue
    }
    if (!methods.includes(pair.method)) {
      methods.push(pair.method)
    }
  }
  return methods
}

const supportsPair = (account: RoutingAccount, pair: RoutingPair): boolean =>
  account.currencies.includes(pair.currency) && account.methods.includes(pair.method)

export const countriesOf = (
  accounts: ReadonlyArray<RoutingAccount>,
  pair: RoutingPair
): ReadonlyArray<string> => {
  const countries = new Set<string>()
  for (const account of countedOf(accounts)) {
    if (!supportsPair(account, pair)) {
      continue
    }
    for (const country of account.countries) {
      countries.add(country)
    }
  }
  return [...countries].toSorted()
}

const recentPairOf = (
  pairs: ReadonlyArray<RoutingPair>,
  recent: RecentPair | undefined
): RoutingPair | undefined => {
  if (recent === undefined) {
    return undefined
  }
  return pairs.find(
    (pair) =>
      pair.currency === recent.currency &&
      (recent.method === undefined || pair.method === recent.method)
  )
}

export const resolveSelection = (
  accounts: ReadonlyArray<RoutingAccount>,
  pairs: ReadonlyArray<RoutingPair>,
  wanted: RoutingWanted,
  recent: RecentPair | undefined,
  merchantCountry: string
): RoutingSelection | undefined => {
  const first = pairs[0]
  if (first === undefined) {
    return undefined
  }
  const exact =
    wanted.currency === null || wanted.method === null
      ? undefined
      : pairs.find(
          (pair) => pair.currency === wanted.currency && pair.method === wanted.method
        )
  const byCurrency =
    wanted.currency === null ? undefined : pairs.find((pair) => pair.currency === wanted.currency)
  const byMethod =
    wanted.method === null ? undefined : pairs.find((pair) => pair.method === wanted.method)
  const pair = exact ?? byCurrency ?? byMethod ?? recentPairOf(pairs, recent) ?? first
  const countries = countriesOf(accounts, pair)
  const country =
    wanted.country !== null && countries.includes(wanted.country)
      ? wanted.country
      : countries.includes(merchantCountry)
        ? merchantCountry
        : countries[0]
  if (country === undefined) {
    return undefined
  }
  return { currency: pair.currency, method: pair.method, country }
}

const supportsSelection = (account: RoutingAccount, selection: RoutingSelection): boolean =>
  supportsPair(account, selection) && account.countries.includes(selection.country)

export const accountsFor = (
  accounts: ReadonlyArray<RoutingAccount>,
  selection: RoutingSelection
): ReadonlyArray<RoutingAccount> => accounts.filter((account) => supportsSelection(account, selection))

export type Shares = ReadonlyMap<string, number>

/** The account that gets the most of these payments first. Accounts that are off close the list. */
export const inOrder = (accounts: ReadonlyArray<RoutingAccount>, shares: Shares): ReadonlyArray<RoutingAccount> =>
  accounts.toSorted(
    (left, right) =>
      Number(right.enabled) - Number(left.enabled) ||
      (shares.get(right.id) ?? 0) - (shares.get(left.id) ?? 0) ||
      (right.rate ?? -1) - (left.rate ?? -1) ||
      left.name.localeCompare(right.name)
  )
