import { Option, Schema } from "effect"
import { faultRecord } from "./errors.ts"
import { reporterOf, reportsTo } from "./send.ts"

const path = "/v1/public/page_errors"
const maxBytes = 8000
const perMinute = 30

const PageError = Schema.Struct({
  page: Schema.Literals(["console", "checkout"]),
  name: Schema.String,
  message: Schema.String,
  stack: Schema.optionalKey(Schema.String)
})

const decodePageError = Schema.decodeUnknownOption(Schema.fromJsonString(PageError))

let minute = 0
let taken = 0

/** Anyone can call this address, so one server takes only a few a minute. */
const hasRoom = (now: number): boolean => {
  const current = Math.floor(now / 60_000)
  if (current !== minute) {
    minute = current
    taken = 0
  }
  taken += 1
  return taken <= perMinute
}

const done = (): Response => new Response(null, { status: 204 })

/**
 * Takes an error from Zepay's own pages and passes it to the log service, so
 * the service's key never reaches a browser. It always answers the same: a
 * page has nothing to do about a report that was not kept.
 */
export const handlePageError = async (request: Request, env: Env): Promise<Response | undefined> => {
  const url = new URL(request.url)
  if (request.method !== "POST" || url.pathname !== path) {
    return undefined
  }
  const ours = request.headers.get("origin") === url.origin
  const size = Number(request.headers.get("content-length") ?? maxBytes + 1)
  if (!ours || size > maxBytes || reportsTo(env) === undefined || !hasRoom(Date.now())) {
    return done()
  }
  const sent = decodePageError(await request.text())
  if (Option.isSome(sent)) {
    const { page, ...fault } = sent.value
    reporterOf(env)(async () => [faultRecord({ source: page, ...fault })])
  }
  return done()
}
