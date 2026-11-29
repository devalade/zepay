import { Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { kekOf } from "../../src/vault/keys.ts"

const reasonOf = async (secret: string | undefined): Promise<string | undefined> => {
  const exit = await Effect.runPromiseExit(kekOf(secret))
  return Exit.isFailure(exit) ? exit.cause.toString() : undefined
}

describe("vault key", () => {
  it("imports a base64 key of the right length", async () => {
    const exit = await Effect.runPromiseExit(kekOf("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="))
    expect(Exit.isSuccess(exit)).toBe(true)
  })

  it("refuses a key that is missing, not base64 or the wrong length", async () => {
    expect(await reasonOf(undefined)).toContain("VAULT_KEK is not set")
    expect(await reasonOf("")).toContain("VAULT_KEK is not set")
    expect(await reasonOf("not base64 at all!")).toContain("VAULT_KEK is not base64")
    expect(await reasonOf("AAECAwQFBgcICQoLDA0ODw==")).toContain("must decode to 32 bytes")
  })
})
