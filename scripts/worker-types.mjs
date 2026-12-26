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
\tget(id: DurableObjectId): { execute(command: string): Promise<string>; applyEvent(messageJson: string): Promise<string>; claimReceipt(): Promise<{ readonly keyMode: "test" | "live" } | null>; releaseReceipt(): Promise<void> };
}
interface RouterStatsNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): {
\t\tsnapshot(accountIdsJson: string): Promise<string>;
\t\tcommit(patchJson: string): Promise<void>;
\t\tlearn(observationsJson: string): Promise<void>;
\t};
}
interface SubscriptionNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): { execute(command: string): Promise<string> };
}
interface PayoutNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): { execute(command: string): Promise<string> };
}
interface VaultNamespace {
\tidFromName(name: string): DurableObjectId;
\tget(id: DurableObjectId): {
\t\ttokenize(requestJson: string): Promise<string>;
\t\tdetokenize(requestJson: string): Promise<string>;
\t\tprovisionNetworkToken(requestJson: string): Promise<string>;
\t\tnetworkToken(requestJson: string): Promise<string>;
\t\tnetworkTokenCryptogram(requestJson: string): Promise<string>;
\t\trefreshNetworkToken(requestJson: string): Promise<string>;
\t\tsetNetworkTokenStatus(requestJson: string): Promise<string>;
\t};
}
`

const rewrites = [
  {
    pattern: /^([ \t]*)PAYMENT: (?:PaymentNamespace|DurableObjectNamespace<import\("\.\/src\/index"\)\.PaymentDO>);$/mu,
    replacement: "$1PAYMENT: PaymentNamespace;"
  },
  {
    pattern: /^([ \t]*)ROUTER_STATS: (?:RouterStatsNamespace|DurableObjectNamespace<import\("\.\/src\/index"\)\.RouterStatsDO>);$/mu,
    replacement: "$1ROUTER_STATS: RouterStatsNamespace;"
  },
  {
    pattern: /^([ \t]*)SUBSCRIPTION: (?:SubscriptionNamespace|DurableObjectNamespace<import\("\.\/src\/index"\)\.SubscriptionDO>);$/mu,
    replacement: "$1SUBSCRIPTION: SubscriptionNamespace;"
  },
  {
    pattern: /^([ \t]*)PAYOUT: (?:PayoutNamespace|DurableObjectNamespace<import\("\.\/src\/index"\)\.PayoutDO>);$/mu,
    replacement: "$1PAYOUT: PayoutNamespace;"
  },
  {
    pattern: /^([ \t]*)VAULT: (?:VaultNamespace|DurableObjectNamespace<import\("\.\/src\/index"\)\.VaultDO>);$/mu,
    replacement: "$1VAULT: VaultNamespace;"
  }
]

const required = [
  "interface PaymentNamespace",
  "interface RouterStatsNamespace",
  "interface SubscriptionNamespace",
  "interface VaultNamespace",
  "interface PayoutNamespace",
  "PAYMENT: PaymentNamespace;",
  "ROUTER_STATS: RouterStatsNamespace;",
  "SUBSCRIPTION: SubscriptionNamespace;",
  "VAULT: VaultNamespace;",
  "PAYOUT: PayoutNamespace;"
]

const anchor = "interface __BaseEnv_Env {"

const say = (message) => {
  process.stdout.write(`worker-types: ${message}\n`)
}

const fail = (message) => {
  process.stderr.write(`worker-types: ${message}\n`)
  process.exit(1)
}

const stripNamespaces = (source) =>
  source.replace(
    /interface PaymentNamespace \{[\s\S]*?\n\}\ninterface RouterStatsNamespace \{[\s\S]*?\n\}\n(?:interface SubscriptionNamespace \{[\s\S]*?\n\}\n)?(?:interface VaultNamespace \{[\s\S]*?\n\}\n)?/u,
    ""
  )

const applyDeclarations = (source) => {
  const stripped = stripNamespaces(source)
  if (!stripped.includes(anchor)) {
    fail(`no ${anchor} in ${relative(root, target)}, wrangler changed its output shape`)
  }
  const withNamespaces = stripped.replace(anchor, `${namespaces}${anchor}`)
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
