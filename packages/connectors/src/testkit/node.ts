import { readFile } from "node:fs/promises"
import { makeFixtureLoader } from "./fixtures.ts"
import type { FixtureLoader } from "./fixtures.ts"

export const nodeReadFile = (absolutePath: string): Promise<string> => readFile(absolutePath, "utf8")

/**
 * The Node half of the fixture loader, kept on its own entry point
 * (`@zepay/connectors/testkit`) so importing the package barrel from
 * `apps/api` never pulls `node:fs` into the Worker bundle.
 */
export const makeNodeFixtureLoader = (directory: string): FixtureLoader =>
  makeFixtureLoader({ directory, readFile: nodeReadFile })
