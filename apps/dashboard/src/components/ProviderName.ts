import type { Html } from "@effect/ui/html"
import { definitionOf } from "@zepay/connectors"
import { BrandMark } from "@zepay/ui"
import { accountBrandOf } from "#domain/accounts"
import type { AccountRow } from "#domain/accounts"
import { shortRef } from "#domain/money"

export interface ProviderBrandOptions {
  readonly connector: string
  readonly name?: string | undefined
  readonly size?: 16 | 20 | 32
}

/** A provider's mark and name, from a connector kind alone. */
export const ProviderBrand = <M>(h: Html.H<M>, options: ProviderBrandOptions) => {
  const definition = definitionOf(options.connector)
  const name = options.name ?? definition?.label ?? options.connector
  return h.span.class("ds-brand-name").children(
    BrandMark(h, { brand: definition?.logo ?? options.connector, name, size: options.size ?? 16 }),
    h.span.children(name)
  )
}

export interface NetworkNameOptions {
  readonly network: string
  readonly name: string
  readonly size?: 16 | 20 | 32
}

/** A mobile money network's mark and the name shoppers and operators know it by. */
export const NetworkName = <M>(h: Html.H<M>, options: NetworkNameOptions) =>
  h.span.class("ds-brand-name").children(
    BrandMark(h, { brand: options.network, name: options.name, size: options.size ?? 16 }),
    h.span.children(options.name)
  )

export interface ProviderNameOptions {
  readonly accounts: ReadonlyArray<AccountRow>
  readonly accountId: string
  readonly size?: 16 | 20 | 32
  readonly className?: string
}

/** A provider account as the console shows it: the brand mark, then the label. */
export const ProviderName = <M>(h: Html.H<M>, options: ProviderNameOptions) => {
  const account = accountBrandOf(options.accounts, options.accountId)
  return h.span.class("ds-brand-name", options.className).children(
    account === undefined
      ? undefined
      : BrandMark(h, { brand: account.brand, name: account.name, size: options.size ?? 16 }),
    h.span.children(account?.name ?? `Account ${shortRef(options.accountId)}`)
  )
}
