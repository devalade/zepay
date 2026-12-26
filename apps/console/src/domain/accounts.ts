import { definitionOf } from "@zepay/connectors"

export interface AccountRow {
  readonly id: string
  readonly connector: string
  readonly label?: string | undefined
}

export interface AccountBrand {
  /** The provider logo id the definitions list declares. */
  readonly brand: string
  readonly name: string
}

/** The brand and the name of one connector account, when the console has it. */
export const accountBrandOf = (
  accounts: ReadonlyArray<AccountRow>,
  id: string
): AccountBrand | undefined => {
  const account = accounts.find((candidate) => candidate.id === id)
  if (account === undefined) {
    return undefined
  }
  const definition = definitionOf(account.connector)
  return {
    brand: definition?.logo ?? account.connector,
    name: account.label ?? definition?.label ?? account.connector
  }
}
