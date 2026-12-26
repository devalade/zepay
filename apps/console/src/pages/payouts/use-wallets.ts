import { definitionOf, definitions } from "@zepay/connectors"
import type { ConnectorDefinition, Wallet } from "@zepay/connectors"
import { useMemo } from "react"
import { useRead, useSession } from "#data/client.ts"

const senders: ReadonlyArray<ConnectorDefinition> = definitions

/** Providers that can send money at all, by name. */
export const senderNames: ReadonlyArray<string> = senders.flatMap((definition) =>
  definition.payoutWallets === undefined || definition.kind === "simulator" ? [] : [definition.label]
)

/** Every wallet a provider that is on can send to right now. Undefined until that is known. */
export const useWallets = (): ReadonlyArray<Wallet> | undefined => {
  const { merchant } = useSession()
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list())
  return useMemo(() => {
    if (accounts.data === undefined) {
      return undefined
    }
    const wallets = accounts.data.data.flatMap((account) => {
      const usable = account.status === "enabled" && (merchant.mode === "test" || account.connector !== "simulator")
      return usable ? (definitionOf(account.connector)?.payoutWallets ?? []) : []
    })
    return [...new Map(wallets.map((wallet) => [`${wallet.country} ${wallet.network}`, wallet])).values()]
  }, [accounts.data, merchant.mode])
}
