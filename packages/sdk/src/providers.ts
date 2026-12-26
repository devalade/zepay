import { definitions, hasSandbox } from "@zepay/connectors"
import type { ConnectorDefinition } from "@zepay/connectors"
import type { Variable } from "./config.ts"

/**
 * The package holds only these facts, not the providers' code: the build
 * writes them out as plain values, and writes the types from them.
 */
export interface ProviderField {
  readonly name: string
  readonly label: string
  readonly optional: boolean
  readonly liveOnly: boolean
  readonly hint?: string | undefined
}

export interface Provider {
  readonly kind: string
  readonly label: string
  readonly sandbox: boolean
  /** Whether it tells Zepay about payments, and so needs Zepay's address. */
  readonly news: boolean
  readonly fields: ReadonlyArray<ProviderField>
}

export interface ProviderKeys {
  readonly [kind: string]: { readonly [field: string]: Variable }
}

const factsOf = (definition: ConnectorDefinition): Provider => ({
  kind: definition.kind,
  label: definition.label,
  sandbox: hasSandbox(definition),
  news: definition.capabilities.webhook !== "none",
  fields: definition.credentialFields.map(({ name, label, optional, liveOnly = false, hint }) => ({
    name,
    label,
    optional,
    liveOnly,
    ...(hint === undefined ? undefined : { hint })
  }))
})

/** Every provider a merchant can connect. The simulator is there from the start, so it needs no line in a file. */
export const providers: ReadonlyArray<Provider> = definitions.flatMap((definition) =>
  definition.kind === "simulator" ? [] : [factsOf(definition)]
)
