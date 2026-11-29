import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const site = path.join(root, "dist", "site")
const dashboard = path.join(root, "apps", "dashboard", "dist")
const checkout = path.join(root, "apps", "checkout", "dist")

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm"

const run = (args) => {
  execFileSync(pnpm, args, { cwd: root, stdio: "inherit" })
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

process.stdout.write(
  `assembled ${path.relative(root, site)} (dashboard at /, checkout at /checkout/)\n`
)
