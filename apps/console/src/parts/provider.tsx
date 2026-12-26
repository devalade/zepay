import { definitionOf } from "@zepay/connectors"
import type { ConnectorAccount } from "@zepay/api-spec"
import { BrandMark } from "@zepay/kit/parts/marks"
import { useRead } from "#data/client.ts"

export interface ProviderAccount {
  readonly brand: string
  readonly name: string
}

export const accountNameOf = (account: ConnectorAccount): string =>
  account.label ?? definitionOf(account.connector)?.label ?? account.connector

/** Names provider accounts by their id. An account removed since keeps a plain name. */
export const useProviders = () => {
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list())
  return (id: string): ProviderAccount => {
    const account = accounts.data?.data.find((entry) => entry.id === id)
    return account === undefined
      ? { brand: "", name: "The provider" }
      : { brand: definitionOf(account.connector)?.logo ?? account.connector, name: accountNameOf(account) }
  }
}

export const ProviderName = ({ brand, name }: ProviderAccount) => (
  <span className="flex min-w-0 items-center gap-2">
    {brand === "" ? null : <BrandMark brand={brand} name={name} />}
    <span className="truncate">{name}</span>
  </span>
)
