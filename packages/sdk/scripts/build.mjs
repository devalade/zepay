import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

/**
 * Makes `dist/npm`, the folder that is published: plain JavaScript and types,
 * with the workspace packages inside. Publish that folder, never this one.
 */
const sdk = path.resolve(import.meta.dirname, "..")
const packages = path.dirname(sdk)
const out = path.join(sdk, "dist", "npm")
const manifest = JSON.parse(readFileSync(path.join(sdk, "package.json"), "utf8"))

const entries = { index: "src/public.ts", effect: "src/effect/index.ts" }

// Every module of the workspace only declares things, so an unused one can go.
const dropUnused = {
  name: "drop-unused-modules",
  setup: (bundler) => {
    bundler.onResolve({ filter: /^@zepay\// }, async ({ path: name, pluginData, ...from }) => {
      if (pluginData === "resolved") {
        return undefined
      }
      const found = await bundler.resolve(name, { ...from, pluginData: "resolved" })
      return { ...found, sideEffects: false }
    })
    bundler.onResolve({ filter: /^\.\.?\// }, ({ path: name, resolveDir }) => ({
      path: path.resolve(resolveDir, name),
      sideEffects: false
    }))
  }
}

const bundle = (options) =>
  build({
    bundle: true,
    format: "esm",
    target: "es2022",
    platform: "neutral",
    external: ["effect"],
    plugins: [dropUnused],
    absWorkingDir: sdk,
    logLevel: "warning",
    ...options
  })

const sizeOf = async (entry) => {
  const { outputFiles } = await bundle({ entryPoints: [entry], minify: true, write: false })
  const [file] = outputFiles
  return `${(file.contents.length / 1024).toFixed(1)} kB minified, ${(gzipSync(file.contents).length / 1024).toFixed(1)} kB gzipped`
}

const specifier = /(from\s+|import\s*\(\s*|import\s+)"([^"]+)"/g

/** The declaration file a specifier names, or undefined when it is not ours to ship. */
const declarationOf = (name, from) => {
  if (name.startsWith("@zepay/")) {
    return path.join(packages, name.slice("@zepay/".length), "dist", "src", "index.d.ts")
  }
  return name.startsWith(".") ? path.resolve(path.dirname(from), name.replace(/\.[jt]s$/, ".d.ts")) : undefined
}

const shippedPathOf = (file) => {
  const [owner, , , ...rest] = path.relative(packages, file).split(path.sep)
  return path.join(out, "types", owner, ...rest)
}

/** Copies the declarations an entry reaches, pointing every import at the copy beside it. */
const shipTypes = (entry) => {
  const pending = [entry]
  const seen = new Set(pending)
  for (const file of pending) {
    const target = shippedPathOf(file)
    const text = readFileSync(file, "utf8")
      .replace(/^\/\/# sourceMappingURL=.*$/m, "")
      .replaceAll(specifier, (whole, keyword, name) => {
        const declaration = declarationOf(name, file)
        if (declaration === undefined) {
          return whole
        }
        if (!seen.has(declaration)) {
          seen.add(declaration)
          pending.push(declaration)
        }
        const beside = path.relative(path.dirname(target), shippedPathOf(declaration)).split(path.sep).join("/")
        return `${keyword}"${beside.startsWith(".") ? beside : `./${beside}`}"`.replace(/\.d\.ts"$/, '.js"')
      })
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
}

rmSync(out, { recursive: true, force: true })
execFileSync(path.resolve(packages, "..", "node_modules", ".bin", "tsc"), ["-b", sdk], { stdio: "inherit" })

await bundle({ entryPoints: entries, outdir: out })

for (const source of Object.values(entries)) {
  shipTypes(path.join(sdk, "dist", source.replace(/\.ts$/, ".d.ts")))
}

const typesOf = (source) => `./types/sdk/${source.replace(/^src\//, "").replace(/\.ts$/, ".d.ts")}`

writeFileSync(
  path.join(out, "package.json"),
  `${JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      description: "Sell from your own app with Zepay: one call to start a payment, one call to know who paid.",
      keywords: ["payments", "mobile money", "africa", "checkout", "subscriptions", "zepay"],
      homepage: "https://zepay.zecreator.com",
      license: "MIT",
      type: "module",
      sideEffects: false,
      engines: { node: ">=20.3" },
      exports: {
        ".": { types: typesOf(entries.index), default: "./index.js" },
        "./effect": { types: typesOf(entries.effect), default: "./effect.js" },
        "./package.json": "./package.json"
      },
      files: ["*.js", "types"],
      peerDependencies: { effect: manifest.dependencies.effect },
      peerDependenciesMeta: { effect: { optional: true } }
    },
    undefined,
    2
  )}\n`
)

copyFileSync(path.resolve(packages, "..", "LICENSE"), path.join(out, "LICENSE"))
if (existsSync(path.join(sdk, "README.md"))) {
  copyFileSync(path.join(sdk, "README.md"), path.join(out, "README.md"))
}

process.stdout.write(`${manifest.name}         ${await sizeOf(entries.index)}\n`)
process.stdout.write(`${manifest.name}/effect  ${await sizeOf(entries.effect)}, effect not counted\n`)
