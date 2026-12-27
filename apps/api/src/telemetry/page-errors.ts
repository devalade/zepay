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

/** Anyone can call a public address, so one server takes only so many a minute. */
export const roomFor = (most: number) => {
  let minute = 0
  let taken = 0
  return (now: number): boolean => {
    const current = Math.floor(now / 60_000)
    if (current !== minute) {
      minute = current
      taken = 0
    }
    taken += 1
    return taken <= most
  }
}

const hasRoom = roomFor(perMinute)

export const done = (): Response => new Response(null, { status: 204 })

/** Sent by a page of this same Zepay, and small. */
export const isFromOurPage = (request: Request, maxBytes: number): boolean =>
  request.headers.get("origin") === new URL(request.url).origin &&
  Number(request.headers.get("content-length") ?? maxBytes + 1) <= maxBytes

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
  if (!isFromOurPage(request, maxBytes) || reportsTo(env) === undefined || !hasRoom(Date.now())) {
    return done()
  }
  const sent = decodePageError(await request.text())
  if (Option.isSome(sent)) {
    const { page, ...fault } = sent.value
    reporterOf(env)(async () => [faultRecord({ source: page, ...fault })])
  }
  return done()
}
