import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { inlineScriptsOf, longestLine, siteHeadersOf, tooLongLinesOf } from "./site-headers.mjs"

const hashOf = (script) => `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`

void test("an inline script is allowed by the hash of its exact bytes, once", () => {
  const script = "\n  // a visitor’s tab\n  go()\n"
  const page = `<head><script>${script}</script></head>`
  const headers = siteHeadersOf([page, page])
  assert.deepEqual(inlineScriptsOf(page), [script])
  assert.equal(headers.split(hashOf(script)).length, 2)
})

void test("a script from a file, data and a commented-out script need no hash", () => {
  const page = [
    '<script type="module" crossorigin src="/assets/a.js"></script>',
    '<script type="application/ld+json">{"a":1}</script>',
    "<!-- <script>old()</script> -->"
  ].join("\n")
  assert.deepEqual(inlineScriptsOf(page), [])
  assert.match(siteHeadersOf([page]), /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/u)
})

void test("no other site can frame a page, and inline scripts are never allowed as a whole", () => {
  const headers = siteHeadersOf([])
  assert.match(headers, /^\/\*\n/u)
  assert.match(headers, /frame-ancestors 'none'/u)
  assert.match(headers, /X-Frame-Options: DENY/u)
  assert.match(headers, /X-Content-Type-Options: nosniff/u)
  assert.doesNotMatch(headers, /script-src[^;]*unsafe/u)
})

void test("a line Cloudflare would drop is found", () => {
  assert.deepEqual(tooLongLinesOf(siteHeadersOf([])), [])
  assert.equal(tooLongLinesOf(`ok\n${"a".repeat(longestLine + 1)}`).length, 1)
})
