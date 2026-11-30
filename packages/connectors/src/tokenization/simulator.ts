import { Effect, Random } from "effect"
import type { NetworkTokenStatus } from "@zepay/domain"
import type {
  NetworkCryptogram,
  NetworkTokenRefresh,
  ProvisionedNetworkToken,
  TokenizationCard,
  TokenizationProviderShape
} from "./protocol.ts"

const fnv = (value: string): number => {
  let hash = 0x81_1c_9d_c5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0
  }
  return hash
}

const digitsOf = (seed: string, length: number): string => {
  let digits = ""
  let current = fnv(seed)
  while (digits.length < length) {
    digits += String(current % 10)
    current = fnv(`${seed}:${current}`)
  }
  return digits
}

const networkTokenOf = (card: TokenizationCard): string => {
  const generated = `4${digitsOf(`network-token:${card.number}`, 15)}`
  if (generated !== card.number) {
    return generated
  }
  const last = Number(generated.at(-1))
  return `${generated.slice(0, -1)}${(last + 1) % 10}`
}

const tokenRefOf = (card: TokenizationCard): string =>
  `nt_${fnv(card.number).toString(16).padStart(8, "0")}${fnv(`${card.number}:${card.expYear}`)
    .toString(16)
    .padStart(8, "0")}`

const hex = (value: number): string => value.toString(16).padStart(8, "0")

/**
 * A deterministic stand-in for a card network's token service. It issues a
 * stable token per card, a fresh cryptogram per call, and reads its lifecycle
 * from the reference a test writes (`nt_suspended…`, `nt_deleted…`).
 */
export const makeSimulatorTokenizationProvider = (): TokenizationProviderShape => ({
  provision: (card) =>
    Effect.succeed<ProvisionedNetworkToken>({
      tokenRef: tokenRefOf(card),
      networkToken: networkTokenOf(card),
      last4: card.last4,
      expiry: { month: card.expMonth, year: card.expYear }
    }),
  cryptogram: (_tokenRef, _amount) =>
    Effect.gen(function* () {
      const first = yield* Random.nextInt
      const second = yield* Random.nextInt
      const cryptogram: NetworkCryptogram = {
        cryptogram: `${hex(first)}${hex(second)}`,
        eci: "05"
      }
      return cryptogram
    }),
  status: (tokenRef) =>
    Effect.succeed<NetworkTokenStatus>(
      tokenRef.includes("deleted")
        ? "deleted"
        : tokenRef.includes("suspended")
          ? "suspended"
          : "active"
    ),
  refresh: (_tokenRef, card) =>
    Effect.succeed<NetworkTokenRefresh>({
      last4: card.last4,
      expiry: { month: card.expMonth, year: card.expYear }
    })
})
