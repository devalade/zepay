import { Context, Schema } from "effect"
import type { Effect } from "effect"
import { NetworkTokenExpiry } from "@zepay/domain"
import type { ConnectorError, Money, NetworkTokenStatus } from "@zepay/domain"

/**
 * What a tokenization provider needs from a card to issue a network token. The
 * PAN is only held for the provision call; the provider returns a token that
 * the vault seals next to the card.
 */
export const TokenizationCard = Schema.Struct({
  number: Schema.String,
  expMonth: Schema.Int,
  expYear: Schema.Int,
  last4: Schema.String
})

export type TokenizationCard = typeof TokenizationCard.Type

export const ProvisionedNetworkToken = Schema.Struct({
  tokenRef: Schema.String,
  networkToken: Schema.String,
  last4: Schema.String,
  expiry: NetworkTokenExpiry
})

export type ProvisionedNetworkToken = typeof ProvisionedNetworkToken.Type

export const NetworkCryptogram = Schema.Struct({
  cryptogram: Schema.String,
  eci: Schema.String
})

export type NetworkCryptogram = typeof NetworkCryptogram.Type

export const NetworkTokenRefresh = Schema.Struct({
  last4: Schema.String,
  expiry: NetworkTokenExpiry
})

export type NetworkTokenRefresh = typeof NetworkTokenRefresh.Type

/**
 * The one-time cryptogram that goes with each use of a network token, plus the
 * lifecycle a real network token service reports back.
 */
export interface TokenizationProviderShape {
  readonly provision: (
    card: TokenizationCard
  ) => Effect.Effect<ProvisionedNetworkToken, ConnectorError>
  readonly cryptogram: (
    tokenRef: string,
    amount: Money
  ) => Effect.Effect<NetworkCryptogram, ConnectorError>
  readonly status: (tokenRef: string) => Effect.Effect<NetworkTokenStatus, ConnectorError>
  /** A reissued card keeps its token; only the last four digits and expiry move. */
  readonly refresh: (
    tokenRef: string,
    card: TokenizationCard
  ) => Effect.Effect<NetworkTokenRefresh, ConnectorError>
}

export class TokenizationProvider extends Context.Service<
  TokenizationProvider,
  TokenizationProviderShape
>()("@zepay/connectors/tokenization/TokenizationProvider") {}
