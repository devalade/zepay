import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import {
  findSecretsInTree,
  parseEnvFile,
  secretIn,
  viteSecretsIn,
  viteSecretsInEnv,
  viteSecretsInFile
} from "./site-guard.mjs"

const secretKey = "sk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const liveKey = "sk_live_fedcba9876543210fedcba9876543210fedcba9876543210"

await describe("site guard", async () => {
  await it("reads the .env lines Vite reads", () => {
    const entries = parseEnvFile(
      [
        "# a comment",
        "",
        "VITE_ZEPAY_BASE_URL=https://zepay.zecreator.com",
        "export VITE_ZEPAY_MOCK=1",
        'VITE_EXAMPLE_PUBLISHABLE_KEY="pk_test_0123456789abcdef"',
        "VAULT_KEY='not-a-vite-name'"
      ].join("\n")
    )
    assert.deepEqual(entries, [
      { name: "VITE_ZEPAY_BASE_URL", value: "https://zepay.zecreator.com" },
      { name: "VITE_ZEPAY_MOCK", value: "1" },
      { name: "VITE_EXAMPLE_PUBLISHABLE_KEY", value: "pk_test_0123456789abcdef" },
      { name: "VAULT_KEY", value: "not-a-vite-name" }
    ])
  })

  await it("fails a VITE_* variable that holds a secret key", () => {
    const found = viteSecretsIn([
      { name: "VITE_ZEPAY_API_KEY", value: secretKey },
      { name: "VITE_ZEPAY_MERCHANT_KEY", value: liveKey }
    ])
    assert.deepEqual(found, [
      { name: "VITE_ZEPAY_API_KEY", label: "a Zepay secret key" },
      { name: "VITE_ZEPAY_MERCHANT_KEY", label: "a Zepay secret key" }
    ])
  })

  await it("leaves the publishable key and the API host alone", () => {
    assert.deepEqual(
      viteSecretsInEnv({
        VITE_EXAMPLE_PUBLISHABLE_KEY: "pk_test_0123456789abcdef0123456789abcdef",
        VITE_ZEPAY_BASE_URL: "https://zepay.zecreator.com",
        VAULT_KEY: secretKey
      }),
      []
    )
  })

  await it("catches the other shapes a copied credential has", () => {
    assert.equal(secretIn("AKIAIOSFODNN7EXAMPLE")?.label, "an AWS access key id")
    assert.equal(secretIn("ghp_0123456789abcdefghijklmnopqrstuvwx")?.label, "a GitHub token")
    assert.equal(secretIn("whsec_test_0123456789abcdef")?.label, "a restricted or webhook signing secret")
    assert.equal(secretIn("sk_ followed by test_ or live_"), undefined)
  })

  await it("finds a key in a real env file", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "zepay-env-"))
    const file = path.join(directory, ".env")
    writeFileSync(file, `VITE_ZEPAY_API_KEY=${secretKey}\n`)
    assert.deepEqual(viteSecretsInFile(file), [{ name: "VITE_ZEPAY_API_KEY", label: "a Zepay secret key" }])
  })

  await it("scans a built tree and names the file it found the key in", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "zepay-site-"))
    mkdirSync(path.join(directory, "checkout"))
    writeFileSync(path.join(directory, "assets.js"), "const pk = 'pk_test_0123456789abcdef'\n")
    writeFileSync(path.join(directory, "checkout", "index.js"), `const key = '${secretKey}'\n`)

    const found = findSecretsInTree(directory)
    assert.equal(found.length, 1)
    assert.equal(path.relative(directory, found[0]?.file), "checkout/index.js")
    assert.equal(found[0]?.label, "a Zepay secret key")
  })
})
