import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode, Money } from "@zepay/domain"
import { paymentMethodKinds } from "@zepay/api-spec"
import type { PaymentMethodKind, RoutingOptimization } from "@zepay/api-spec"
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
  readonly costPerApproval: Money
  readonly payments: number
}

export interface RoutingAccount {
  readonly id: string
  readonly connector: string
  readonly name: string
  readonly enabled: boolean
  readonly breakerOpen: boolean
  readonly rate: number | undefined
  readonly cost: Money | undefined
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

export interface PaymentChoice {
  readonly currency: CurrencyCode
  readonly method: PaymentMethodKind | undefined
}

export interface RankedRow {
  readonly account: RoutingAccount
  readonly rank: number | undefined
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
      breakerOpen: row !== undefined && row.payments >= 3 && row.authorizationRate < 0.5,
      rate: row?.authorizationRate,
      cost: row?.costPerApproval,
      payments: row?.payments ?? 0,
      methods: definition.capabilities.methods,
      currencies: definition.capabilities.currencies,
      countries: definition.capabilities.countries,
      simulator: account.connector === "simulator"
    })
  }
  return rows
}

const pairRank = (pair: RoutingPair): number =>
  currencyCodes.indexOf(pair.currency) * paymentMethodKinds.length +
  paymentMethodKinds.indexOf(pair.method)

// Only a real provider account offers a currency and method to the merchant:
// the simulator accepts everything, so it would otherwise offer every pair.
export const routingPairsOf = (
  accounts: ReadonlyArray<RoutingAccount>
): ReadonlyArray<RoutingPair> => {
  const pairs = new Map<string, RoutingPair>()
  for (const account of accounts) {
    if (account.simulator) {
      continue
    }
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
  for (const account of accounts) {
    if (account.simulator || !supportsPair(account, pair)) {
      continue
    }
    for (const country of account.countries) {
      countries.add(country)
    }
  }
  return [...countries].toSorted()
}

const mostFrequent = <T>(values: ReadonlyArray<T>): T | undefined => {
  const counts = new Map<T, number>()
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  let best: T | undefined
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return best
}

export const mostUsedOf = (
  payments: ReadonlyArray<PaymentChoice>
): RecentPair | undefined => {
  const currency = mostFrequent(payments.map((payment) => payment.currency))
  if (currency === undefined) {
    return undefined
  }
  const method = mostFrequent(
    payments.flatMap((payment) => (payment.method === undefined ? [] : [payment.method]))
  )
  return { currency, method }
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

const isEligible = (account: RoutingAccount): boolean => account.enabled && !account.breakerOpen

const supportsSelection = (account: RoutingAccount, selection: RoutingSelection): boolean =>
  account.currencies.includes(selection.currency) &&
  account.methods.includes(selection.method) &&
  account.countries.includes(selection.country)

export const accountsFor = (
  accounts: ReadonlyArray<RoutingAccount>,
  selection: RoutingSelection,
  mode: "test" | "live"
): ReadonlyArray<RoutingAccount> =>
  accounts.filter(
    (account) =>
      (mode === "test" || !account.simulator) && supportsSelection(account, selection)
  )

const byApproval = (left: RoutingAccount, right: RoutingAccount): number =>
  (right.rate ?? -1) - (left.rate ?? -1) || left.name.localeCompare(right.name)

const byCost = (left: RoutingAccount, right: RoutingAccount): number =>
  Number(
    (left.cost?.amount ?? BigInt(Number.MAX_SAFE_INTEGER)) -
      (right.cost?.amount ?? BigInt(Number.MAX_SAFE_INTEGER))
  ) || byApproval(left, right)

const orderForOptimization = (
  eligible: ReadonlyArray<RoutingAccount>,
  optimize: RoutingOptimization
): ReadonlyArray<RoutingAccount> => {
  if (eligible.length === 0) {
    return eligible
  }
  if (optimize === "approval") {
    return eligible.toSorted(byApproval)
  }
  const best = Math.max(...eligible.map((account) => account.rate ?? 0))
  const band = best - 0.05
  const inside = eligible.filter(
    (account) => account.rate !== undefined && account.rate >= band
  )
  const outside = eligible.filter(
    (account) => account.rate === undefined || account.rate < band
  )
  return [...inside.toSorted(byCost), ...outside.toSorted(byApproval)]
}

const offRank = (account: RoutingAccount): number => (account.enabled ? 1 : 2)

export const rankedRows = (
  accounts: ReadonlyArray<RoutingAccount>,
  optimize: RoutingOptimization
): ReadonlyArray<RankedRow> => {
  const eligible = accounts.filter(isEligible)
  const off = accounts
    .filter((account) => !isEligible(account))
    .toSorted((left, right) => offRank(left) - offRank(right) || byApproval(left, right))
  const ranked = orderForOptimization(eligible, optimize).map(
    (account, index): RankedRow => ({ account, rank: index + 1 })
  )
  return [...ranked, ...off.map((account): RankedRow => ({ account, rank: undefined }))]
}
