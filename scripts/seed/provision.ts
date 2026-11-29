import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { devKeyIds, devMerchant, devPublishableKey, devSecretKey } from "./dev.ts"

export interface ProvisionResult {
  readonly ok: boolean
  readonly detail: string
}

const hashOf = (plaintext: string): string => createHash("sha256").update(plaintext).digest("hex")

const merchantSql = (): string => {
  const secretHash = hashOf(devSecretKey)
  const publishableHash = hashOf(devPublishableKey)
  return [
    `INSERT OR IGNORE INTO merchants (id, name, email, country, status, created_at, updated_at) VALUES ('${devMerchant.id}', '${devMerchant.name}', '${devMerchant.email}', '${devMerchant.country}', 'active', '${devMerchant.createdAt}', '${devMerchant.createdAt}')`,
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at) VALUES ('${devKeyIds.secret}', '${devMerchant.id}', 'secret', '${secretHash}', 'sk_test_seed', 'active', '${devMerchant.createdAt}')`,
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at) VALUES ('${devKeyIds.publishable}', '${devMerchant.id}', 'publishable', '${publishableHash}', 'pk_test_seed', 'active', '${devMerchant.createdAt}')`
  ].join("; ")
}

export const provisionDevMerchant = (apiDir: string): ProvisionResult => {
  const result = spawnSync(
    "pnpm",
    ["exec", "wrangler", "d1", "execute", "zepay", "--local", "--command", merchantSql()],
    {
      cwd: apiDir,
      encoding: "utf8",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" }
    }
  )
  if (result.error !== undefined) {
    return { ok: false, detail: result.error.message }
  }
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ""}`.trim().split("\n").slice(-6).join("\n")
    return { ok: false, detail }
  }
  return { ok: true, detail: "local merchant and dev keys present" }
}
