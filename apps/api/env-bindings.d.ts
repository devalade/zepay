import type { D1Migration } from "@cloudflare/vitest-plugin"

// Bindings the test worker supplies through `miniflare.bindings` in
// vitest.config.ts. `wrangler types` cannot know them, so they merge into the
// generated `Env` here instead of being hand-added to the generated file.
declare global {
	interface __BaseEnv_Env {
		TEST_MIGRATIONS: Array<D1Migration>
		VAULT_KEY?: string
		VAULT_KEK?: string
		OPERATOR_TOKEN?: string
		MAIL_CAPTURE?: string
		PUBLIC_URL?: string
		ASSETS?: {
			fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
		}
	}
}
