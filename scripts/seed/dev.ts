/**
 * Local-only fixtures. The worker only knows these rows because `pnpm seed`
 * inserts them into the local D1 database, so the keys are inert against any
 * deployed worker and must never be used as real credentials.
 */
export const devMerchant = {
  id: "mer_01SEEDSEEDSEEDSEEDSEEDSEED",
  name: "Seed Merchant (local only)",
  email: "seed@zepay.test",
  country: "NG",
  createdAt: "2026-01-01T00:00:00.000Z"
} as const

export const devSecretKey = "sk_test_seed_local_dev_key_0001"
export const devPublishableKey = "pk_test_seed_local_dev_key_0001"

export const devKeyIds = {
  secret: "key_01SEEDSEEDSEEDSEEDSEEDSEED",
  publishable: "key_01SEEDSEEDSEEDSEEDSEEDSEE2"
} as const

/** The simulator's own default secret, from `simulatorDefaults`. */
export const simulatorWebhookSecret = "simulator-not-a-secret"

/**
 * `3ds` in a card token is the simulator's documented magic card, and a token
 * id is all the simulator reads. The vault cannot mint one, so this is the one
 * identifier the seed invents rather than tokenizing.
 */
export const threeDsToken = "tok_3DS00000000000000000000000"

export interface CardFixture {
  readonly token: "visa" | "mastercard" | "verve" | "amex"
  readonly number: string
  readonly expMonth: number
  readonly expYear: number
  readonly cvc: string
}

export const cardFixtures: ReadonlyArray<CardFixture> = [
  { token: "visa", number: "4242424242424242", expMonth: 12, expYear: 2035, cvc: "123" },
  { token: "mastercard", number: "5555555555554444", expMonth: 9, expYear: 2034, cvc: "456" },
  { token: "verve", number: "5060990000000008", expMonth: 3, expYear: 2036, cvc: "789" },
  { token: "amex", number: "378282246310005", expMonth: 6, expYear: 2033, cvc: "1234" }
]

export interface AccountFixture {
  readonly role: "primary" | "secondary" | "standby" | "degraded"
  readonly label: string
  readonly credentials: Readonly<Record<string, string>>
}

export const accountFixtures: ReadonlyArray<AccountFixture> = [
  { role: "primary", label: "seed-nigeria", credentials: {} },
  { role: "secondary", label: "seed-emea", credentials: {} },
  // A healthy third account keeps a forced-failure storm from leaving every
  // weighted account's breaker open at once, which would refuse routing.
  { role: "standby", label: "seed-standby", credentials: {} },
  // `failureRate` is the simulator's chaos knob: 1 turns every call into a 503.
  { role: "degraded", label: "seed-degraded", credentials: { failureRate: "1" } }
]

export const seedWebhookUrl = "https://seed.invalid/zepay/webhooks"
