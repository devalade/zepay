#!/usr/bin/env node
// `wrangler types` types the two RPC namespaces as its generated mapped types,
// which the type-aware lint reads as `error`, and it cannot know the bindings
// the test worker adds. This regenerates the file and re-applies the structural
// namespace declarations in one command, so nobody hand-edits it again.
// The test-only bindings live in apps/api/env-bindings.d.ts, which merges into
// the generated `Env` and survives any regeneration.
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"

const root = join(import.meta.dirname, "..")
const target = join(root, "apps/api/worker-configuration.d.ts")

const namespaces = `interface PaymentNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): { execute(command: string): Promise<string> };
}
interface RouterStatsNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): {
\t\tsnapshot(accountIdsJson: string): Promise<string>;
\t\tcommit(patchJson: string): Promise<void>;
\t};
}
`

const rewrites = [
  {
    pattern: /^([ \t]*)PAYMENT: DurableObjectNamespace<import\("\.\/src\/index"\)\.PaymentDO>;$/mu,
    replacement: "$1PAYMENT: PaymentNamespace;"
  },
  {
    pattern: /^([ \t]*)ROUTER_STATS: DurableObjectNamespace<import\("\.\/src\/index"\)\.RouterStatsDO>;$/mu,
    replacement: "$1ROUTER_STATS: RouterStatsNamespace;"
  }
]

const required = ["interface PaymentNamespace", "interface RouterStatsNamespace", "PAYMENT: PaymentNamespace;", "ROUTER_STATS: RouterStatsNamespace;"]

const anchor = "interface __BaseEnv_Env {"

const say = (message) => {
  process.stdout.write(`worker-types: ${message}\n`)
}

const fail = (message) => {
  process.stderr.write(`worker-types: ${message}\n`)
  process.exit(1)
}

const applyDeclarations = (source) => {
  if (source.includes("interface PaymentNamespace")) {
    return source
  }
  if (!source.includes(anchor)) {
    fail(`no ${anchor} in ${relative(root, target)}, wrangler changed its output shape`)
  }
  const withNamespaces = source.replace(anchor, `${namespaces}${anchor}`)
  return rewrites.reduce((text, { pattern, replacement }) => {
    if (!pattern.test(text)) {
      fail(`no generated line matched ${String(pattern)}, wrangler changed its output shape`)
    }
    return text.replace(pattern, replacement)
  }, withNamespaces)
}

const check = (source) => {
  const missing = []
  for (const name of required) {
    if (!source.includes(name)) {
      missing.push(name)
    }
  }
  if (missing.length > 0) {
    fail(`${relative(root, target)} is missing ${missing.join(", ")}; run pnpm types:worker`)
  }
  say(`${relative(root, target)} carries the structural declarations`)
}

const write = (source) => {
  writeFileSync(target, applyDeclarations(source))
  say(`wrote ${relative(root, target)}`)
}

const mode = process.argv[2] ?? "generate"

if (mode === "generate") {
  execFileSync("pnpm", ["exec", "wrangler", "types"], {
    cwd: join(root, "apps/api"),
    stdio: "inherit"
  })
  write(readFileSync(target, "utf8"))
} else if (mode === "patch") {
  write(readFileSync(target, "utf8"))
} else if (mode === "check") {
  check(readFileSync(target, "utf8"))
} else {
  fail(`unknown mode ${mode}, expected generate, patch or check`)
}
