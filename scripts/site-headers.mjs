import { createHash } from "node:crypto"

export const longestLine = 2000

const commentOrScript = /<!--[\s\S]*?-->|<script(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'>])*)>([\s\S]*?)<\/script\s*>/giu
const attribute = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gu
const executableTypes = new Set(["", "module", "text/javascript", "application/javascript", "importmap", "speculationrules"])

const attributesOf = (source) =>
  new Map([...source.matchAll(attribute)].map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? ""]))

export const inlineScriptsOf = (html) =>
  [...html.matchAll(commentOrScript)].flatMap(([, source, body]) => {
    if (source === undefined) {
      return []
    }
    const attributes = attributesOf(source)
    const type = (attributes.get("type") ?? "").trim().toLowerCase()
    return attributes.has("src") || !executableTypes.has(type) || body === "" ? [] : [body]
  })

const hashOf = (script) => `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`

// Cloudflare adds its Web Analytics script to the pages of a site that turned it on.
const policyOf = (hashes) =>
  [
    "default-src 'self'",
    ["script-src 'self' https://static.cloudflareinsights.com", ...hashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://cloudflareinsights.com",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'"
  ].join("; ")

export const siteHeadersOf = (pages) => {
  const hashes = [...new Set(pages.flatMap(inlineScriptsOf).map(hashOf))].toSorted((left, right) => left.localeCompare(right))
  return [
    "/*",
    `  Content-Security-Policy: ${policyOf(hashes)}`,
    "  X-Frame-Options: DENY",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Strict-Transport-Security: max-age=31536000",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
    ""
  ].join("\n")
}

export const tooLongLinesOf = (text) => text.split("\n").filter((line) => line.length > longestLine)
