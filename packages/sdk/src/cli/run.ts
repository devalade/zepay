import { Connection } from "../http.ts"
import type { ZepayError } from "../error.ts"
import { readSecretKey } from "../key.ts"
import type { Mode } from "../models.ts"
import { providers } from "../providers.ts"
import type { Provider } from "../providers.ts"
import { productionUrl } from "../zepay.ts"
import { applyStep } from "./apply.ts"
import { checkConfig } from "./check.ts"
import { fileText, pulledFrom } from "./file.ts"
import { variableOf } from "./names.ts"
import { needsYes, planOf } from "./plan.ts"
import type { Step } from "./plan.ts"
import { readState } from "./state.ts"
import type { State } from "./state.ts"
import { linesOf, missingWords, planWords, webhookAddress } from "./words.ts"
import type { Line } from "./words.ts"

export type Loaded =
  | { readonly _tag: "loaded"; readonly value: unknown }
  | { readonly _tag: "absent" }
  | { readonly _tag: "broken"; readonly problem: string }

/** Everything the commands touch outside themselves. */
export interface World {
  readonly say: (text: string) => void
  /** Undefined when nobody is there to answer. */
  readonly ask: ((question: string) => Promise<string>) | undefined
  readonly read: (variable: string) => string | undefined
  readonly load: () => Promise<Loaded>
  /** The file that is there now, and the name a new one gets. */
  readonly file: { readonly present: string | undefined; readonly fresh: string }
  readonly write: (name: string, text: string) => Promise<void>
  readonly accountId: (merchantId: string, mode: Mode, kind: string) => string
  readonly paint: (line: Line) => string
  readonly fetch: typeof fetch
}

export interface Flags {
  readonly live: boolean
  readonly yes: boolean
  readonly url: string | undefined
  readonly env: string | undefined
}

/** True when the command did what was asked. */
type Done = Promise<boolean>

const failed = (world: World, ...lines: ReadonlyArray<string>): false => {
  world.say(lines.join("\n"))
  return false
}

const failureWords = (error: ZepayError): string => `${error.message}${error.traceId === undefined ? "" : ` (Trace ID for support: ${error.traceId})`}`

const isYes = (answer: string): boolean => /^y(?:es)?$/iu.test(answer.trim())

const agree = async (world: World, flags: Flags, question: string): Done => {
  if (flags.yes) {
    return true
  }
  if (world.ask === undefined) {
    return failed(world, "Nobody is here to say yes, so nothing changed. Add --yes to go ahead.")
  }
  return isYes(await world.ask(`${question} [y/N] `)) || failed(world, "Nothing changed.")
}

interface Reached {
  readonly connection: Connection
  readonly baseUrl: string
  readonly state: State
}

/** Opens Zepay with the key, once the key and `--live` say the same thing. */
const reach = async (world: World, flags: Flags): Promise<Reached | undefined> => {
  const key = readSecretKey(world.read("ZEPAY_SECRET_KEY"))
  if (!key.ok) {
    failed(world, key.error.code === "secret_key_missing" ? `Put your secret key in ${flags.env ?? ".env"} as ZEPAY_SECRET_KEY. It is in Developers in the console.` : key.error.message)
    return undefined
  }
  if ((key.mode === "live") !== flags.live) {
    failed(
      world,
      flags.live
        ? "ZEPAY_SECRET_KEY is a test key. Use your live key with --live, or leave --live out."
        : "ZEPAY_SECRET_KEY is a live key. Add --live to work on what real shoppers pay for, or use your test key."
    )
    return undefined
  }
  const baseUrl = flags.url ?? world.read("ZEPAY_URL") ?? productionUrl
  const connection = new Connection({ secretKey: () => key, baseUrl, timeout: 30_000, retries: 2, fetch: world.fetch })
  const state = await readState(connection)
  if (!state.ok) {
    failed(world, failureWords(state.error))
    return undefined
  }
  world.say(`${state.value.merchantName}, ${state.value.mode}\n`)
  return { connection, baseUrl, state: state.value }
}

const apply = async (world: World, { connection, baseUrl }: Reached, steps: ReadonlyArray<Step>): Done => {
  for (const [index, step] of steps.entries()) {
    const done = await applyStep(connection, step)
    const [first] = linesOf(step)
    if (!done.ok) {
      return failed(world, `\nThis did not work: ${first?.text ?? ""}\n${failureWords(done.error)}`, index === 0 ? "Nothing changed." : "What is above it in the list is done. Fix this and push again to finish.")
    }
    if (step._tag === "connect" && step.provider.news) {
      world.say(`\nIn ${step.provider.label}'s dashboard, keep this webhook address:\n  ${webhookAddress(baseUrl, step.provider.kind, step.id)}`)
    }
  }
  return true
}

const saleWords = (steps: ReadonlyArray<Step>, file: string | undefined): ReadonlyArray<string> => {
  const made = steps.find((step) => step._tag === "make_product")
  const [price] = made?.prices ?? []
  if (made === undefined || price === undefined) {
    return []
  }
  const typed = file !== undefined && /\.m?ts$/u.test(file)
  return [
    "",
    "Sell it from your app:",
    ...(typed ? [`  import type config from "./${file}"`, "  const zepay = new Zepay<typeof config>()"] : ["  const zepay = new Zepay()"]),
    `  zepay.checkout({ product: "${made.key}.${price.key}", user: { id: "your user's ID" } })`
  ]
}

export const push = async (world: World, flags: Flags): Done => {
  const loaded = await world.load()
  if (loaded._tag === "absent") {
    return failed(world, "There is no zepay.config file here. Make one with: npx zepay init", "If you already sell with Zepay, make it from what you have: npx zepay pull")
  }
  if (loaded._tag === "broken") {
    return failed(world, loaded.problem)
  }
  const checked = checkConfig(loaded.value)
  if (!checked.ok) {
    return failed(world, `Fix this in ${world.file.present ?? "the file"} first:`, "", ...checked.problems.map((problem) => `  ${problem}`))
  }
  const reached = await reach(world, flags)
  if (reached === undefined) {
    return false
  }
  const { state } = reached
  const plan = planOf(checked.config, state, { read: world.read, accountId: (kind) => world.accountId(state.merchantId, state.mode, kind) })
  if (plan.missing.length > 0) {
    return failed(world, ...missingWords(plan.missing, reached.baseUrl, flags.env ?? ".env"))
  }
  const lines = planWords(plan)
  if (lines.length > 0) {
    world.say(`${lines.map((line) => world.paint(line)).join("\n")}\n`)
  }
  const changes = plan.steps.some(needsYes)
  if (changes && !(await agree(world, flags, state.mode === "live" ? "Change what real shoppers see and pay?" : "Make these changes in test?"))) {
    return false
  }
  if (!(await apply(world, reached, plan.steps))) {
    return false
  }
  world.say([changes ? "Done." : "Zepay already matches the file.", ...saleWords(plan.steps, world.file.present)].join("\n"))
  return true
}

const providersNamed = (names: ReadonlyArray<string>) => {
  const wanted = names.flatMap((name) => (name.trim() === "" ? [] : [name.trim().toLowerCase()]))
  return {
    found: providers.filter(({ kind, label }) => wanted.some((name) => name === kind || name === label.toLowerCase())),
    unknown: wanted.filter((name) => !providers.some(({ kind, label }) => name === kind || name === label.toLowerCase()))
  }
}

const variablesOf = (chosen: ReadonlyArray<Provider>): ReadonlyArray<string> => [
  "ZEPAY_SECRET_KEY",
  ...chosen.flatMap((provider) => provider.fields.filter((field) => !field.optional).map((field) => variableOf(provider, field)))
]

const exampleProduct = {
  key: "pro",
  name: "Pro",
  description: undefined,
  prices: [
    { key: "monthly", every: "month", amounts: [{ currency: "XOF", amount: 5000 }] },
    { key: "yearly", every: "year", amounts: [{ currency: "XOF", amount: 50_000 }] }
  ]
}

export const init = async (world: World, names: ReadonlyArray<string>): Done => {
  const { present, fresh } = world.file
  if (present !== undefined) {
    return failed(world, `${present} is already here. Change it, then run: npx zepay push`)
  }
  const asked =
    names.length > 0 || world.ask === undefined
      ? names
      : (await world.ask(`Which providers do you have an account with?\n  ${providers.map(({ kind }) => kind).join(", ")}\nName them with commas, or press Enter to choose later: `)).split(",")
  const { found, unknown } = providersNamed(asked)
  if (unknown.length > 0) {
    return failed(world, `Zepay does not have ${unknown.join(", ")}. It has: ${providers.map(({ kind }) => kind).join(", ")}.`)
  }
  await world.write(fresh, fileText({ providers: found, routing: "approval", products: [exampleProduct] }))
  world.say(
    [
      `\nMade ${fresh}. Next:`,
      "  1. Change the example product to what you sell.",
      `  2. Put these in .env, and keep .env out of git:`,
      ...variablesOf(found).map((variable) => `       ${variable}=`),
      "  3. Run: npx zepay push"
    ].join("\n")
  )
  return true
}

export const pull = async (world: World, flags: Flags): Done => {
  const reached = await reach(world, flags)
  if (reached === undefined) {
    return false
  }
  const { parts, namings } = pulledFrom(reached.state)
  const { present, fresh } = world.file
  const products = namings.filter(({ path: [kind] }) => kind === "products").length
  const questions = [
    ...(present === undefined ? [] : [`Replace what is in ${present}?`]),
    ...(namings.length === 0 ? [] : [`Give ${products === 0 ? "your prices" : products === 1 ? "1 product and its prices" : `${products} products and their prices`} the names in the file, so your code can use them?`])
  ]
  for (const question of questions) {
    if (!(await agree(world, flags, question))) {
      return false
    }
  }
  for (const { path, key } of namings) {
    const saved = await reached.connection.send({ method: "PATCH", path, body: { key }, repeatable: true }, {}, (fields) => fields.text("id"))
    if (!saved.ok) {
      return failed(world, failureWords(saved.error), "The file was not written. Run it again to finish.")
    }
  }
  const name = present ?? fresh
  await world.write(name, fileText(parts))
  world.say([`${present === undefined ? "Made" : "Replaced"} ${name}.`, ...(parts.providers.length === 0 ? [] : ["Your providers' keys stay with Zepay. Put them in .env only to change them from here."])].join("\n"))
  return true
}
