import { readdir, readFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"

const roots = ["apps", "packages/ui/src"]

const tokensFile = "packages/ui/src/tokens.css"

// Brand logos, country flags and vendored Fluid Functionalism source carry
// their own colours. Zepay's own styles still take every colour from tokens.css.
const allowed = [
  /^packages\/ui\/src\/brands\//,
  /^packages\/ui\/src\/flags\./,
  /^packages\/ui\/src\/fluid\//
]

const literal = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g

const declarations = (css) =>
  [...css.replaceAll(/\/\*[\s\S]*?\*\//g, "").matchAll(/\{([^{}]*)\}/g)]
    .flatMap((match) => match[1].split(";"))
    .map((declaration) => declaration.slice(declaration.indexOf(":") + 1))
    .join("\n")

export const colourLiterals = (css) => declarations(css).match(literal) ?? []

const walk = async (dir) => {
  const found = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        found.push(...(await walk(path)))
      }
    } else if (entry.name.endsWith(".css")) {
      found.push(path)
    }
  }
  return found
}

export const scan = async (cwd) => {
  const files = (await Promise.all(roots.map((root) => walk(join(cwd, root))))).flat().map((path) => ({
    file: relative(cwd, path).split(sep).join("/"),
    path
  }))
  const offenders = []
  for (const { file, path } of files) {
    if (file === tokensFile || allowed.some((pattern) => pattern.test(file))) {
      continue
    }
    for (const value of colourLiterals(await readFile(path, "utf8"))) {
      offenders.push(`${file}: ${value}`)
    }
  }
  return offenders
}

