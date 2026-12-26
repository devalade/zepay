import { cp, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "vite"

// Writes the landing page's words and pictures into its HTML, so a visitor
// reads it before any script arrives.
const root = path.resolve(import.meta.dirname, "..")
const drawn = path.join(root, "dist", "landing-render")
const page = path.join(root, "dist", "landing.html")
const slot = "<!--landing-->"

await build({
  root,
  logLevel: "warn",
  ssr: { noExternal: true },
  build: { ssr: "src/landing/render.tsx", outDir: drawn, ssrEmitAssets: true, copyPublicDir: false, emptyOutDir: true }
})
const { render } = await import(pathToFileURL(path.join(drawn, "render.js")).href)
const html = await readFile(page, "utf8")
if (!html.includes(slot)) {
  throw new Error(`${page} has no ${slot} to fill`)
}
await writeFile(page, html.replace(slot, () => render()))
// Its pictures are named by the browser build's own rule, so the addresses already match.
await cp(path.join(drawn, "assets"), path.join(root, "dist", "assets"), { recursive: true, filter: (file) => !/\.(js|css)$/.test(file) })
await rm(drawn, { recursive: true, force: true })
