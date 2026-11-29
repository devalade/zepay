import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { accountFixtures, cardFixtures, seedWebhookUrl } from "./dev.ts"
import { arrayField, isJsonObject, objectField, stringField } from "./http.ts"
import type { Client, JsonObject } from "./http.ts"
import type { CardToken } from "./plan.ts"
import { required, sleep, write } from "./util.ts"

const apiDir = resolve(import.meta.dirname, "../../apps/api")

export const ensureAccounts = async (
  client: Client,
  slug: string
): Promise<ReadonlyMap<string, string>> => {
  const listed = await client.get("/v1/connector_accounts")
  if (listed.status !== 200) {
    throw new Error(`GET /v1/connector_accounts answered ${listed.status}: ${listed.text.slice(0, 160)}`)
  }
  const existing = new Map<string, string>()
  for (const entry of arrayField(listed.body, "data")) {
    if (!isJsonObject(entry)) {
      continue
    }
    const label = stringField(entry, "label")
    const id = stringField(entry, "id")
    if (label !== undefined && id !== undefined) {
      existing.set(label, id)
    }
  }
  const ids = new Map<string, string>()
  for (const fixture of accountFixtures) {
    const known = existing.get(fixture.label)
    if (known !== undefined) {
      ids.set(fixture.role, known)
      continue
    }
    const created = await client.post(
      "/v1/connector_accounts",
      {
        connector: "simulator",
        label: fixture.label,
        credentials: fixture.credentials,
        enabled: true
      },
      `seed-${slug}-account-${fixture.label}`
    )
    if (created.status !== 201) {
      throw new Error(
        `creating the ${fixture.label} account answered ${created.status}: ${created.text.slice(0, 160)}`
      )
    }
    ids.set(fixture.role, required(stringField(created.body, "id"), "a connector account id"))
    write(`connector account ${fixture.label} created`)
  }
  return ids
}

// The degraded account must not be a fallback: a base-mode payment that lands
// on it fails availability instead of the decline its amount asks for. It is
// enabled only for the outage window.
export const setAccountStatus = async (
  client: Client,
  slug: string,
  accountId: string,
  status: "enabled" | "disabled"
): Promise<void> => {
  const reply = await client.patch(
    `/v1/connector_accounts/${accountId}`,
    { status },
    `seed-${slug}-account-status-${status}-${accountId.slice(-6)}`
  )
  if (reply.status !== 200) {
    throw new Error(`setting ${accountId} to ${status} answered ${reply.status}: ${reply.text.slice(0, 160)}`)
  }
}

const routingBase = (ids: ReadonlyMap<string, string>): JsonObject => ({
  rules: [],
  split: {
    weights: [
      { connectorAccountId: required(ids.get("primary"), "the primary account"), weight: 70 },
      { connectorAccountId: required(ids.get("secondary"), "the secondary account"), weight: 20 },
      { connectorAccountId: required(ids.get("standby"), "the standby account"), weight: 10 }
    ]
  },
  bandit: { explorationFloor: 0.05, decay: 0.999 },
  maxAttempts: 2
})

const routingOutage = (ids: ReadonlyMap<string, string>): JsonObject => ({
  rules: [
    {
      id: "seed-outage",
      when: {},
      accounts: [
        required(ids.get("degraded"), "the degraded account"),
        required(ids.get("primary"), "the primary account"),
        required(ids.get("secondary"), "the secondary account")
      ]
    }
  ],
  bandit: { explorationFloor: 0.05, decay: 0.999 },
  maxAttempts: 3
})

export const putRouting = async (
  client: Client,
  ids: ReadonlyMap<string, string>,
  slug: string,
  phase: "base" | "outage",
  suffix: string
): Promise<void> => {
  const reply = await client.put(
    "/v1/routing",
    phase === "base" ? routingBase(ids) : routingOutage(ids),
    `seed-${slug}-routing-${phase}-${suffix}`
  )
  if (reply.status !== 200) {
    throw new Error(`PUT /v1/routing (${phase}) answered ${reply.status}: ${reply.text.slice(0, 160)}`)
  }
}

const routingReady = async (client: Client, slug: string): Promise<boolean> => {
  const reply = await client.post(
    "/v1/routing/simulate",
    {
      amount: { currency: "NGN", amount: "100000" },
      currency: "NGN",
      method: "card",
      sampleSize: 2
    },
    `seed-${slug}-routing-probe`
  )
  return reply.status === 200 && arrayField(reply.body, "results").length > 0
}

// A run leaves circuit breakers open behind it, and the engine refuses every
// payment while each eligible account is blocked. Wait for the cooldown rather
// than record a run of no_eligible_connector as a simulator disagreement.
export const awaitRouting = async (client: Client, slug: string): Promise<number> => {
  const started = Date.now()
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await routingReady(client, slug)) {
      return Date.now() - started
    }
    await sleep(1000)
  }
  return -1
}

// The vault mints a random id per call and does not replay an Idempotency-Key,
// so a cached token id is what keeps a second run's payment bodies identical to
// the first run's. The cache sits next to the local database for that reason.
const tokenCachePath = (): string => resolve(apiDir, ".wrangler/seed/tokens.json")

const readTokenCache = (): Map<CardToken, string> => {
  const tokens = new Map<CardToken, string>()
  try {
    const parsed: unknown = JSON.parse(readFileSync(tokenCachePath(), "utf8"))
    if (!isJsonObject(parsed)) {
      return tokens
    }
    for (const card of cardFixtures) {
      const value = parsed[card.token]
      if (typeof value === "string" && value.startsWith("tok_")) {
        tokens.set(card.token, value)
      }
    }
  } catch {
    return tokens
  }
  return tokens
}

const writeTokenCache = (tokens: ReadonlyMap<CardToken, string>): void => {
  const path = tokenCachePath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(tokens), null, 2)}\n`)
}

export const mintTokens = async (
  vault: Client,
  slug: string
): Promise<ReadonlyMap<CardToken, string>> => {
  const tokens = readTokenCache()
  for (const card of cardFixtures) {
    if (tokens.has(card.token)) {
      continue
    }
    const reply = await vault.post(
      "/v1/tokens",
      {
        card: {
          number: card.number,
          expMonth: card.expMonth,
          expYear: card.expYear,
          cvc: card.cvc,
          holderName: "Seed Customer"
        }
      },
      `seed-${slug}-token-${card.token}`
    )
    const id = stringField(reply.body, "id")
    if (reply.status !== 201 || id === undefined) {
      throw new Error(`tokenizing the ${card.token} fixture answered ${reply.status}: ${reply.text.slice(0, 160)}`)
    }
    tokens.set(card.token, id)
  }
  writeTokenCache(tokens)
  write(`vault: ${tokens.size} card tokens ready`)
  return tokens
}

export const ensureWebhookEndpoint = async (
  client: Client,
  slug: string
): Promise<string | undefined> => {
  const listed = await client.get("/v1/webhook_endpoints")
  if (listed.status === 200) {
    for (const entry of arrayField(listed.body, "data")) {
      if (isJsonObject(entry) && stringField(entry, "url") === seedWebhookUrl) {
        return stringField(entry, "id")
      }
    }
  }
  const created = await client.post(
    "/v1/webhook_endpoints",
    {
      url: seedWebhookUrl,
      description: "seed sink (delivers nowhere, which is the point of the DLQ)",
      events: ["payment.succeeded", "payment.failed"]
    },
    `seed-${slug}-webhook-endpoint`
  )
  return stringField(objectField(created.body, "endpoint"), "id")
}
