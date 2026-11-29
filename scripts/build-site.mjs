import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { findSecretsInTree, viteSecretsInEnv, viteSecretsInFile } from "./site-guard.mjs"

const root = path.resolve(import.meta.dirname, "..")
const site = path.join(root, "dist", "site")
const dashboard = path.join(root, "apps", "dashboard", "dist")
const checkout = path.join(root, "apps", "checkout", "dist")

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm"

const run = (args) => {
  execFileSync(pnpm, args, { cwd: root, stdio: "inherit" })
}

const report = (title, findings) => {
  process.stderr.write(`${title}\n`)
  for (const finding of findings) {
    process.stderr.write(`  ${finding.name ?? finding.file}: ${finding.label}\n`)
  }
}

// Vite inlines every VITE_* variable it can see into the bundle. A secret key
// there is readable by anyone who opens the page, so the build refuses to run
// rather than publish one.
const envFiles = [".env", ".env.local"]
  .flatMap((name) => (existsSync(path.join(root, name)) ? [path.join(root, name)] : []))

const configured = [
  ...viteSecretsInEnv(process.env),
  ...envFiles.flatMap((file) => viteSecretsInFile(file))
]

if (configured.length > 0) {
  report(
    "refusing to build: a VITE_* variable holds something shaped like a secret key.\n" +
      "Those variables are compiled into the browser bundle. Remove the value, or move it into the Worker's secrets.",
    configured
  )
  process.exit(1)
}

run(["--filter", "@zepay/dashboard", "build"])
run(["--filter", "@zepay/checkout", "build"])

for (const directory of [dashboard, checkout]) {
  if (!existsSync(directory)) {
    process.stderr.write(`missing build output: ${directory}\n`)
    process.exit(1)
  }
}

rmSync(site, { recursive: true, force: true })
mkdirSync(path.join(site, "checkout"), { recursive: true })
cpSync(dashboard, site, { recursive: true })
cpSync(checkout, path.join(site, "checkout"), { recursive: true })

// A payment page lives at /p/:productId. The checkout bundle already draws it
// from the pathname, and its assets are absolute under /checkout/, so one copy
// of the page shell serves every product.
mkdirSync(path.join(site, "p"), { recursive: true })
cpSync(path.join(checkout, "index.html"), path.join(site, "p", "index.html"))

// A subscriber's page lives at /s/:token and reuses the same checkout shell.
mkdirSync(path.join(site, "s"), { recursive: true })
cpSync(path.join(checkout, "index.html"), path.join(site, "s", "index.html"))

// Second line of defence: something the guard cannot see (a plugin, a JSON
// fixture, a hard-coded literal) may still have put a key in the output.
const leaked = findSecretsInTree(site).map((finding) => ({
  name: path.relative(root, finding.file),
  label: finding.label
}))

if (leaked.length > 0) {
  report("refusing to ship: the built site contains something shaped like a secret key.", leaked)
  process.exit(1)
}

process.stdout.write(
  `assembled ${path.relative(root, site)} (dashboard at /, checkout at /checkout/, payment pages at /p/)\n`
)
