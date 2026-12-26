import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { createInterface } from "node:readline/promises"
import { pathToFileURL } from "node:url"
import { parseArgs, stripVTControlCharacters } from "node:util"
import { isObject, parseJson } from "../fields.ts"
import type { Mode } from "../models.ts"
import { setting } from "../runtime.ts"
import { init, pull, push } from "./run.ts"
import type { Loaded, World } from "./run.ts"
import type { Line } from "./words.ts"

const help = `Zepay from a file: what you sell, and which providers you use.

  npx zepay init [provider …]   Make the zepay.config file
  npx zepay push                Make Zepay match the file. It shows the changes and asks first
  npx zepay pull                Make the file from what Zepay has now

  --live         Work in live, with your sk_live_ key
  --env <file>   Read keys from this file, not from .env.local and .env
  --yes          Go ahead without asking
  --url <url>    Another Zepay installation

It reads your secret key from ZEPAY_SECRET_KEY.
`

const fileNames = ["zepay.config.ts", "zepay.config.mts", "zepay.config.js", "zepay.config.mjs"]

const say = (text: string): void => {
  process.stdout.write(`${text}\n`)
}

const colours = { "+": 32, "~": 33, "-": 31, "·": 90 } as const satisfies Record<Line["mark"], number>

const inColour = process.stdout.isTTY && (process.env["NO_COLOR"] ?? "") === ""

const paint = ({ mark, text }: Line): string => {
  const plain = `  ${mark} ${stripVTControlCharacters(text)}`
  return inColour ? `\u001B[${colours[mark]}m${plain}\u001B[0m` : plain
}

const ask = async (question: string): Promise<string> => {
  const line = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await line.question(question)
  } finally {
    line.close()
  }
}

const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

/** The same account ID each time for a merchant, a mode and a provider. */
const accountId = (merchantId: string, mode: Mode, kind: string): string => {
  const digest = createHash("sha256").update(`${merchantId} ${mode} ${kind}`).digest()
  const text = Array.from({ length: 26 }, (_, index) => letters.charAt((digest[index] ?? 0) % (index === 0 ? 8 : 32)))
  return `ca_${text.join("")}`
}

const messageOf = (cause: unknown): string => (typeof cause === "object" && cause !== null && "message" in cause ? String(cause.message) : String(cause))

const codeOf = (cause: unknown): string => (typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "")

const loadProblem = (name: string, cause: unknown): string => {
  if (messageOf(cause).includes("import statement outside a module")) {
    return `Your package.json says "type": "commonjs", so Node cannot read ${name}. Rename it to ${name.replace(/\.([jt]s)$/u, ".m$1")}.`
  }
  switch (codeOf(cause)) {
    case "ERR_UNKNOWN_FILE_EXTENSION":
      return `Node ${process.versions.node} cannot read ${name}. Use Node 22.18 or newer, or rename it to zepay.config.mjs.`
    case "ERR_MODULE_NOT_FOUND":
      return `${messageOf(cause)}\nIf it is @zepay/sdk, install it in this project first.`
    default:
      return `${name} could not be read: ${messageOf(cause)}`
  }
}

const load = async (name: string | undefined): Promise<Loaded> => {
  if (name === undefined) {
    return { _tag: "absent" }
  }
  try {
    const file: unknown = await import(pathToFileURL(path.resolve(name)).href)
    return { _tag: "loaded", value: typeof file === "object" && file !== null && "default" in file ? file.default : undefined }
  } catch (error) {
    return { _tag: "broken", problem: loadProblem(name, error) }
  }
}

/** A name this Node reads in this project without a warning. Only an ES module project can use plain `.ts`. */
const freshName = async (): Promise<string> => {
  const manifest = existsSync("package.json") ? parseJson(await readFile("package.json", "utf8")) : undefined
  const isModule = isObject(manifest) && manifest["type"] === "module"
  const readsTypes = process.features.typescript !== undefined && process.features.typescript !== false
  if (!readsTypes) {
    return "zepay.config.mjs"
  }
  return isModule ? "zepay.config.ts" : "zepay.config.mts"
}

/** False when the file that was asked for is not there. What the shell already has wins over both. */
const readEnvironment = (asked: string | undefined): boolean => {
  if (asked !== undefined && !existsSync(asked)) {
    return false
  }
  for (const name of asked === undefined ? [".env.local", ".env"] : [asked]) {
    if (existsSync(name)) {
      process.loadEnvFile(name)
    }
  }
  return true
}

const read = () => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        live: { type: "boolean", default: false },
        yes: { type: "boolean", short: "y", default: false },
        help: { type: "boolean", short: "h", default: false },
        env: { type: "string" },
        url: { type: "string" }
      }
    })
  } catch (error) {
    return messageOf(error)
  }
}

const main = async (): Promise<boolean> => {
  const given = read()
  if (typeof given === "string") {
    say(`${given}\n\n${help}`)
    return false
  }
  const { positionals, values } = given
  const [command, ...rest] = positionals
  if (values.help || command === undefined) {
    say(help)
    return true
  }
  if (!readEnvironment(values.env)) {
    say(`There is no file ${values.env ?? ""} here.`)
    return false
  }
  const present = fileNames.find((name) => existsSync(name))
  const world: World = {
    say,
    ask: process.stdin.isTTY && process.stdout.isTTY ? ask : undefined,
    read: (variable) => setting(undefined, variable),
    load: () => load(present),
    file: { present, fresh: await freshName() },
    write: (name, text) => writeFile(name, text),
    accountId,
    paint,
    fetch: globalThis.fetch
  }
  const flags = { live: values.live, yes: values.yes, url: values.url, env: values.env }
  switch (command) {
    case "init":
      return init(world, rest)
    case "push":
      return push(world, flags)
    case "pull":
      return pull(world, flags)
    default:
      say(`There is no "${command}" here.\n\n${help}`)
      return false
  }
}

process.exitCode = (await main()) ? 0 : 1
