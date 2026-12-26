import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { Effect, Schema } from "effect"
import type { AdminKeyListQuery, AdminMerchantListQuery } from "@zepay/api-spec"
import { ApiKeyId, MerchantId } from "@zepay/domain"
import { makeOperatorClient } from "@zepay/sdk/effect"
import type { OperatorClient, ZepayFailure } from "@zepay/sdk/effect"

type Command =
  | "create-merchant"
  | "list-merchants"
  | "create-key"
  | "list-keys"
  | "revoke-key"
  | "enable-live"

type MerchantQuery = { -readonly [Key in keyof AdminMerchantListQuery]: AdminMerchantListQuery[Key] }

type KeyQuery = { -readonly [Key in keyof AdminKeyListQuery]: AdminKeyListQuery[Key] }

const commands: ReadonlyArray<Command> = [
  "create-merchant",
  "list-merchants",
  "create-key",
  "list-keys",
  "revoke-key",
  "enable-live"
]

const write = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

const fail = (message: string): never => {
  process.stderr.write(`admin: ${message}\n`)
  process.exit(1)
}

const usage = (): void => {
  process.stdout.write(
    [
      "usage: pnpm admin <command> [options]",
      "",
      "commands:",
      "  create-merchant --name <name> --country <NG> [--email <email>]",
      "  list-merchants [--limit <n>] [--cursor <merchant id>]",
      "  create-key --merchant <id> --kind <secret|publishable> --mode <test|live>",
      "  list-keys --merchant <id> [--limit <n>] [--cursor <key id>]",
      "  revoke-key --id <key id>",
      "  enable-live --merchant <id>",
      "",
      "reads ZEPAY_BASE_URL and OPERATOR_TOKEN from the environment or a .env file."
    ].join("\n")
  )
}

const loadDotEnv = (): void => {
  const path = resolve(process.cwd(), ".env")
  if (existsSync(path)) {
    process.loadEnvFile(path)
  }
}

const requiredEnv = (name: string): string => {
  const value = process.env[name]
  return value === undefined || value.length === 0
    ? fail(`${name} is not set; add it to your environment or .env`)
    : value
}

const printFailure = (failure: ZepayFailure): void => {
  if (failure._tag === "ApiError") {
    write(`error ${failure.code}: ${failure.message} (trace ${failure.traceId})`)
    return
  }
  write(`request failed (${failure.reason}): ${failure.message}`)
}

const run = <A>(effect: Effect.Effect<A, ZepayFailure>): Promise<A | undefined> =>
  Effect.runPromise(
    effect.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          printFailure(error)
          process.exitCode = 1
          return undefined
        })
      )
    )
  )

const clientOf = (): Promise<OperatorClient> => {
  loadDotEnv()
  return Effect.runPromise(
    makeOperatorClient({
      baseUrl: requiredEnv("ZEPAY_BASE_URL"),
      operatorToken: requiredEnv("OPERATOR_TOKEN")
    })
  )
}

const requiredOption = (value: string | undefined, name: string): string =>
  value === undefined || value.length === 0 ? fail(`--${name} is required`) : value

const kindOf = (value: string | undefined): "secret" | "publishable" => {
  const kind = requiredOption(value, "kind")
  switch (kind) {
    case "secret":
    case "publishable":
      return kind
    default:
      return fail("--kind must be secret or publishable")
  }
}

const modeOf = (value: string | undefined): "test" | "live" => {
  const mode = requiredOption(value, "mode")
  switch (mode) {
    case "test":
    case "live":
      return mode
    default:
      return fail("--mode must be test or live")
  }
}

const limitOf = (value: string | undefined): number | undefined => {
  if (value === undefined) {
    return undefined
  }
  const limit = Number(value)
  return Number.isInteger(limit) && limit > 0 ? limit : fail("--limit must be a positive integer")
}

const merchantIdOf = (value: string | undefined): MerchantId =>
  Schema.decodeUnknownSync(MerchantId)(requiredOption(value, "merchant"))

const apiKeyIdOf = (value: string | undefined): ApiKeyId =>
  Schema.decodeUnknownSync(ApiKeyId)(requiredOption(value, "id"))

const createMerchant = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({
    args,
    options: {
      name: { type: "string" },
      email: { type: "string" },
      country: { type: "string", default: "NG" }
    }
  })
  const name = requiredOption(parsed.values.name, "name")
  const request =
    parsed.values.email === undefined
      ? { name, country: parsed.values.country }
      : { name, email: parsed.values.email, country: parsed.values.country }
  const merchant = await run(client.admin.createMerchant(request))
  if (merchant !== undefined) {
    write(`created merchant ${merchant.id}`)
    write(`  name    ${merchant.name}`)
    write(`  country ${merchant.country}`)
    write(`  status  ${merchant.status}`)
  }
}

const listMerchants = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({
    args,
    options: { limit: { type: "string" }, cursor: { type: "string" } }
  })
  const limit = limitOf(parsed.values.limit)
  const query: MerchantQuery = {}
  if (limit !== undefined) {
    query.limit = limit
  }
  if (parsed.values.cursor !== undefined) {
    query.cursor = parsed.values.cursor
  }
  const page = await run(client.admin.listMerchants(query))
  if (page === undefined) {
    return
  }
  write("id                             name                 country status")
  for (const merchant of page.data) {
    write(
      `${merchant.id.padEnd(30, " ")} ${merchant.name.slice(0, 20).padEnd(20, " ")} ${merchant.country.padEnd(7, " ")} ${merchant.status}`
    )
  }
  write(page.hasMore ? `more: --cursor ${page.nextCursor ?? ""}` : `${page.data.length} merchant(s)`)
}

const createKey = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({
    args,
    options: {
      merchant: { type: "string" },
      kind: { type: "string" },
      mode: { type: "string" }
    }
  })
  const created = await run(
    client.admin.createKey(merchantIdOf(parsed.values.merchant), {
      kind: kindOf(parsed.values.kind),
      mode: modeOf(parsed.values.mode)
    })
  )
  if (created === undefined) {
    return
  }
  write(`created ${created.kind} key ${created.id}`)
  write(`  mode   ${created.mode}`)
  write(`  prefix ${created.prefix}`)
  write("")
  write(created.plaintext)
  write("")
  write("This key is shown once and will not be shown again. Store it now.")
}

const listKeys = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({
    args,
    options: { merchant: { type: "string" }, limit: { type: "string" }, cursor: { type: "string" } }
  })
  const limit = limitOf(parsed.values.limit)
  const query: KeyQuery = {}
  if (limit !== undefined) {
    query.limit = limit
  }
  if (parsed.values.cursor !== undefined) {
    query.cursor = parsed.values.cursor
  }
  const page = await run(client.admin.listKeys(merchantIdOf(parsed.values.merchant), query))
  if (page === undefined) {
    return
  }
  write("id                             kind        mode prefix       status")
  for (const key of page.data) {
    write(
      `${key.id.padEnd(30, " ")} ${key.kind.padEnd(11, " ")} ${key.mode.padEnd(4, " ")} ${key.prefix.padEnd(12, " ")} ${key.status}`
    )
  }
  write(page.hasMore ? `more: --cursor ${page.nextCursor ?? ""}` : `${page.data.length} key(s)`)
}

const revokeKey = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({ args, options: { id: { type: "string" } } })
  const key = await run(client.admin.revokeKey(apiKeyIdOf(parsed.values.id)))
  if (key !== undefined) {
    write(`revoked ${key.kind} key ${key.id} (${key.status})`)
  }
}

// Turning live on mints the merchant's live secret and publishable keys. The
// operator passes the secret key to the merchant out of band; the server keeps
// only hashes, so it is shown here once.
const enableLive = async (client: OperatorClient, args: ReadonlyArray<string>): Promise<void> => {
  const parsed = parseArgs({ args, options: { merchant: { type: "string" } } })
  const live = await run(client.admin.enableLive(merchantIdOf(parsed.values.merchant)))
  if (live === undefined) {
    return
  }
  write(`enabled live for ${live.merchantId}`)
  write(`  secret      ${live.secretKey}`)
  write(`  publishable ${live.publishableKey}`)
  write("")
  write("These keys are shown once and will not be shown again. Store them now.")
}

const main = async (): Promise<void> => {
  const [command, ...args] = process.argv.slice(2)
  if (command === undefined || command === "--help" || command === "-h") {
    usage()
    return
  }
  const known = commands.find((candidate) => candidate === command)
  if (known === undefined) {
    fail(`unknown command ${command}; run pnpm admin --help`)
  }
  const client = await clientOf()
  switch (known) {
    case "create-merchant":
      return createMerchant(client, args)
    case "list-merchants":
      return listMerchants(client, args)
    case "create-key":
      return createKey(client, args)
    case "list-keys":
      return listKeys(client, args)
    case "revoke-key":
      return revokeKey(client, args)
    case "enable-live":
      return enableLive(client, args)
    default:
      return fail(`unknown command ${command}; run pnpm admin --help`)
  }
}

await main()
