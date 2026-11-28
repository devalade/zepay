import { Effect, Option, Schema } from "effect"

export interface FixtureLoaderConfig {
  readonly directory: string
  readonly readFile: (absolutePath: string) => Promise<string>
}

export interface FixtureLoader {
  readonly text: (name: string) => Effect.Effect<string>
  readonly json: (name: string) => Effect.Effect<unknown>
}

const joinPath = (directory: string, name: string): string =>
  directory.endsWith("/") ? `${directory}${name}` : `${directory}/${name}`

/**
 * Reads fixtures from `directory` through the caller's `readFile`, so the
 * loader carries no Node import and the barrel stays bundle-safe for Workers.
 * `json` returns the parsed value undecoded: adapters decode it with their own
 * schema. A missing or malformed fixture is a defect, which fails the test with
 * the fixture name instead of an empty response.
 */
export const makeFixtureLoader = (config: FixtureLoaderConfig): FixtureLoader => {
  const text = (name: string): Effect.Effect<string> =>
    Effect.tryPromise({
      try: () => config.readFile(joinPath(config.directory, name)),
      catch: (cause) => new Error(`fixture ${name} could not be read: ${String(cause)}`)
    }).pipe(Effect.orDie)

  const json = (name: string): Effect.Effect<unknown> =>
    Effect.flatMap(text(name), (content) => {
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(content)
      return Option.isSome(decoded)
        ? Effect.succeed(decoded.value)
        : Effect.die(new Error(`fixture ${name} is not valid JSON`))
    })

  return { text, json }
}
