import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
          VAULT_KEY: "zepay-test-vault-key",
          // A fixed 32-byte test key. Production reads the real KEK from Secrets.
          VAULT_KEK: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
          OPERATOR_TOKEN: "operator-test-token"
        }
      }
    }))
  ],
  test: {
    setupFiles: ["./test/setup.ts"]
  }
})
