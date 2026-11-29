import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

/**
 * Values that must never be baked into a browser bundle. `sk_` covers Zepay's
 * own secret keys; the rest are the shapes a copied credential usually has.
 */
export const secretShapes = [
  { label: "a Zepay secret key", pattern: /sk_(test|live)_[A-Za-z0-9]/ },
  { label: "a restricted or webhook signing secret", pattern: /(rk|whsec)_[A-Za-z0-9_-]{10,}/ },
  { label: "an AWS access key id", pattern: /AKIA[0-9A-Z]{16}/ },
  { label: "a GitHub token", pattern: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { label: "a Slack token", pattern: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { label: "a private key block", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ }
]

export const secretIn = (value) => secretShapes.find(({ pattern }) => pattern.test(value))

/**
 * The minimal `.env` reader Vite itself understands: `NAME=value`, an optional
 * `export ` prefix, `#` comments, and single or double quotes around the value.
 */
export const parseEnvFile = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.replace(/^export\s+/, ""))
    .flatMap((line) => {
      const index = line.indexOf("=")
      if (index <= 0) {
        return []
      }
      const name = line.slice(0, index).trim()
      const raw = line.slice(index + 1).trim()
      const value =
        (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
          ? raw.slice(1, -1)
          : raw
      return [{ name, value }]
    })

/** Every `VITE_*` entry whose value looks like a credential. */
export const viteSecretsIn = (entries) =>
  entries.flatMap(({ name, value }) => {
    const secret = secretIn(value)
    return name.startsWith("VITE_") && secret !== undefined
      ? [{ name, label: secret.label }]
      : []
  })

export const viteSecretsInEnv = (environment) =>
  viteSecretsIn(Object.entries(environment).map(([name, value]) => ({ name, value: String(value) })))

export const viteSecretsInFile = (file) =>
  viteSecretsIn(parseEnvFile(readFileSync(file, "utf8")))

const filesUnder = (directory) =>
  readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry)
    return statSync(full).isDirectory() ? filesUnder(full) : [full]
  })

/** Every built file that contains something shaped like a secret key. */
export const findSecretsInTree = (directory) =>
  filesUnder(directory).flatMap((file) => {
    const secret = secretIn(readFileSync(file, "utf8"))
    return secret === undefined ? [] : [{ file, label: secret.label }]
  })
