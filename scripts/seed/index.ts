import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { devMerchant, devPublishableKey, devSecretKey } from "./dev.ts"
import { runFollowups } from "./followups.ts"
import { arrayField, createClient, isJsonObject, stringField } from "./http.ts"
import type { Client } from "./http.ts"
import { runPayments } from "./payments.ts"
import type { PaymentRun } from "./payments.ts"
import { buildPlan, defaultPayments } from "./plan.ts"
import type { OutageWindow, PaymentPlan } from "./plan.ts"
import { provisionDevMerchant } from "./provision.ts"
import {
  awaitRouting,
  ensureAccounts,
  ensureWebhookEndpoint,
  mintTokens,
  putRouting,
  setAccountStatus
} from "./setup.ts"
import { renderSummary, summarize } from "./summary.ts"
import { positiveInt, required, slugOf, write, writeAll } from "./util.ts"

const apiDir = resolve(import.meta.dirname, "../../apps/api")

const printHelp = (): void =>
  writeAll([
    "usage: pnpm seed [--seed <text>] [--payments <n>] [--base-url <url>] [--concurrency <n>] [--no-provision]",
    "",
    "Drives a running `pnpm dev:api` worker through its HTTP surface and prints a summary.",
    "The same seed always produces the same plan, and re-running it replays instead of duplicating."
  ])

const printOverview = async (client: Client): Promise<void> => {
  const reply = await client.get("/v1/analytics/overview")
  if (reply.status !== 200) {
    write(`analytics overview answered ${reply.status}, skipping`)
    return
  }
  const rows = arrayField(reply.body, "byErrorClass").flatMap((entry) => {
    if (!isJsonObject(entry)) {
      return []
    }
    const code = stringField(entry, "code")
    const count = entry.count
    return code === undefined || typeof count !== "number" ? [] : [`  ${code.padEnd(28, " ")} ${count}`]
  })
  write("analytics byErrorClass (attempts in the default 30 day window)")
  writeAll(rows.length === 0 ? ["  none"] : rows)
  const authorizationRate = reply.body?.authorizationRate
  if (typeof authorizationRate === "number") {
    write(`analytics authorizationRate ${(authorizationRate * 100).toFixed(1)}%`)
  }
}

const phaseLabel = (kind: string, window: OutageWindow | undefined, payments: ReadonlyArray<PaymentPlan>): string => {
  const from = payments[0]?.index ?? 0
  const to = payments.at(-1)?.index ?? 0
  return window === undefined
    ? `${kind}: payments ${from}..${to}`
    : `${kind}: payments ${from}..${to} (degraded account first)`
}

interface MergedRuns {
  readonly runs: ReadonlyArray<PaymentRun>
  readonly byIndex: ReadonlyMap<number, PaymentRun>
  readonly plans: ReadonlyMap<number, PaymentPlan>
}

const mergeRuns = (
  runs: ReadonlyArray<PaymentRun>,
  extra: ReadonlyArray<PaymentRun>
): MergedRuns => {
  const all = [...runs, ...extra]
  const byIndex = new Map<number, PaymentRun>()
  const plans = new Map<number, PaymentPlan>()
  for (const run of all) {
    byIndex.set(run.observation.plan.index, run)
    plans.set(run.observation.plan.index, run.observation.plan)
  }
  return { runs: all, byIndex, plans }
}

const printKeys = (baseUrl: string): void =>
  writeAll([
    "dashboard: pnpm dev:dashboard with",
    `  VITE_ZEPAY_BASE_URL=${baseUrl}`,
    "  then open the console and paste this secret key on its sign-in screen:",
    `  ${devSecretKey}`,
    "checkout: VITE_ZEPAY_PUBLISHABLE_KEY (publishable only) and a session link",
    `  ${devPublishableKey}`,
    `merchant: ${devMerchant.id}`
  ])

const main = async (): Promise<void> => {
  const parsed = parseArgs({
    args: process.argv.slice(2),
    options: {
      seed: { type: "string", default: "zepay" },
      payments: { type: "string", default: String(defaultPayments) },
      "base-url": { type: "string", default: "http://127.0.0.1:8787" },
      concurrency: { type: "string", default: "8" },
      "no-provision": { type: "boolean", default: false },
      help: { type: "boolean", default: false }
    }
  })
  if (parsed.values.help === true) {
    printHelp()
    return
  }

  const seed = parsed.values.seed ?? "zepay"
  const slug = slugOf(seed)
  const baseUrl = (parsed.values["base-url"] ?? "http://127.0.0.1:8787").replace(/\/+$/u, "")
  const concurrency = positiveInt(parsed.values.concurrency, 8, "--concurrency")
  const paymentCount = positiveInt(parsed.values.payments, defaultPayments, "--payments")
  const plan = buildPlan({ seed, payments: paymentCount })
  const client = createClient(baseUrl, devSecretKey)
  const vault = createClient(baseUrl, devPublishableKey)

  const health = await client.get("/health")
  if (health.status !== 200) {
    write(`the API at ${baseUrl} is not ready (HTTP ${health.status})`)
    write(health.text.slice(0, 400))
    write("start it with `pnpm dev:api`; a VAULT_KEK refusal means apps/api/.dev.vars is missing")
    process.exitCode = 1
    return
  }

  if (parsed.values["no-provision"] !== true) {
    const provisioned = provisionDevMerchant(apiDir)
    if (!provisioned.ok) {
      write(`could not provision the local dev merchant: ${provisioned.detail}`)
      write("run `pnpm db:migrate` first, then `pnpm seed` again")
      process.exitCode = 1
      return
    }
    write(provisioned.detail)
  }

  const ids = await ensureAccounts(client, slug)
  const degraded = required(ids.get("degraded"), "the degraded account")
  await setAccountStatus(client, slug, degraded, "disabled")
  await putRouting(client, ids, slug, "base", "1")
  const waited = await awaitRouting(client, slug)
  if (waited < 0) {
    write("routing: circuit breakers are still open; some payments may report no_eligible_connector")
  } else if (waited > 1000) {
    write(`routing: waited ${waited}ms for open circuit breakers to cool down`)
  }
  const tokens = await mintTokens(vault, slug)

  const payments = plan.payments
  // The last few payments run after the webhook endpoint exists, so the
  // deliveries page has real rows without every refund in the run retrying a
  // sink that does not exist.
  const tailSize = Math.min(8, Math.max(2, Math.floor(payments.length * 0.02)))
  const bodyEnd = Math.max(plan.outage.end, payments.length - tailSize)
  const outageEnd = Math.min(plan.outage.end, bodyEnd)
  const before = payments.slice(0, plan.outage.start)
  const during = payments.slice(plan.outage.start, outageEnd)
  const after = payments.slice(outageEnd, bodyEnd)
  const tail = payments.slice(bodyEnd)

  write(phaseLabel("warming", undefined, before))
  const first = await runPayments(client, before, tokens, slug, concurrency)
  if (during.length > 0) {
    await setAccountStatus(client, slug, degraded, "enabled")
    await putRouting(client, ids, slug, "outage", "window")
    write(phaseLabel("outage", plan.outage, during))
  }
  const middle = await runPayments(client, during, tokens, slug, concurrency)
  await putRouting(client, ids, slug, "base", "2")
  await setAccountStatus(client, slug, degraded, "disabled")
  write(phaseLabel("recovering", undefined, after))
  const last = await runPayments(client, after, tokens, slug, concurrency)

  const merged = mergeRuns(first, [...middle, ...last])
  write(`follow-ups: ${plan.followups.length} steps`)
  const followups = await runFollowups(
    client,
    plan.followups,
    merged.plans,
    merged.byIndex,
    slug,
    Math.max(concurrency, 12)
  )

  const endpoint = await ensureWebhookEndpoint(client, slug)
  write(`webhook endpoint: ${endpoint ?? "unavailable"}`)
  write(phaseLabel("webhook tail", undefined, tail))
  const trailing = await runPayments(client, tail, tokens, slug, concurrency)
  const summary = summarize(
    [...merged.runs, ...trailing].map((run) => run.observation),
    followups
  )

  write("")
  writeAll(renderSummary(summary, seed))
  const failed = followups.filter((result) => !result.ok)
  if (failed.length > 0) {
    write("")
    write("follow-up failures")
    writeAll(
      failed.slice(0, 10).map((result) => `  #${result.step.index} ${result.step._tag}: ${result.detail}`)
    )
  }
  write("")
  await printOverview(client)
  write("")
  printKeys(baseUrl)
  if (summary.mismatches.length > 0) {
    write("the simulator did not match the plan; see the mismatches above")
    process.exitCode = 1
  }
}

try {
  await main()
} catch (error) {
  write(`seed failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
