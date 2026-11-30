import { Option } from "effect"
import { isUsableNetworkToken } from "@zepay/domain"
import type { NetworkToken } from "@zepay/domain"
import type { NetworkCryptogram } from "./deps.ts"

export interface NetworkTokenUse {
  readonly tokenRef: string
  readonly networkToken: string
  readonly last4: string
  readonly expiry: NetworkToken["expiry"]
  readonly cryptogram: string
  readonly eci: string
}

/**
 * The card number stays in the vault unless the chosen provider accepts a
 * network token and the card has an active one. A suspended or deleted token
 * falls back to the card, and a provider that does not accept one never sees it.
 */
export const networkTokenUseOf = (
  accepts: boolean,
  token: Option.Option<NetworkToken>,
  cryptogram: Option.Option<NetworkCryptogram>
): Option.Option<NetworkTokenUse> => {
  if (!accepts || Option.isNone(token) || Option.isNone(cryptogram)) {
    return Option.none()
  }
  if (!isUsableNetworkToken(token.value)) {
    return Option.none()
  }
  return Option.some({
    tokenRef: token.value.tokenRef,
    networkToken: token.value.networkToken,
    last4: token.value.last4,
    expiry: token.value.expiry,
    cryptogram: cryptogram.value.cryptogram,
    eci: cryptogram.value.eci
  })
}
