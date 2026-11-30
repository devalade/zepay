import { Schema } from "effect"
import { Timestamp } from "../time.ts"

export const networkTokenStatuses = ["active", "suspended", "deleted"] as const

export const NetworkTokenStatus = Schema.Literals(networkTokenStatuses)

export type NetworkTokenStatus = typeof NetworkTokenStatus.Type

export const NetworkTokenExpiry = Schema.Struct({
  month: Schema.Int,
  year: Schema.Int
})

export type NetworkTokenExpiry = typeof NetworkTokenExpiry.Type

/**
 * A card stand-in issued by the card network through a tokenization provider.
 * The token keeps its `tokenRef` when the shopper's card is reissued; only the
 * last four digits and the expiry follow the new card.
 */
export const NetworkToken = Schema.Struct({
  tokenRef: Schema.String,
  networkToken: Schema.String,
  last4: Schema.String,
  expiry: NetworkTokenExpiry,
  status: NetworkTokenStatus,
  updatedAt: Timestamp
})

export type NetworkToken = typeof NetworkToken.Type

export const isUsableNetworkToken = (token: NetworkToken): boolean => token.status === "active"
