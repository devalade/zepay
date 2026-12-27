import { Effect, Option, Schema } from "effect"
import { sessionCookieName } from "@zepay/api-spec"
import { hashApiKey } from "../auth/keys.ts"
import { findSession } from "../db/sessions.ts"
import { cookieOf } from "../http/media.ts"
import { scrub } from "./scrub.ts"
import { done, isFromOurPage } from "./page-errors.ts"
import { roomFor } from "./room.ts"
import { reporterOf, reportsTo } from "./send.ts"

const path = "/v1/public/screens"
const maxBytes = 1000
const hasRoom = roomFor(300)

const Screen = Schema.Struct({
  place: Schema.Literals(["landing", "login", "docs", "demo", "console", "checkout"]),
  // No digit fits, so neither does a record's ID.
  screen: Schema.String.check(Schema.isPattern(/^\/[a-z/$-]{0,60}$/u)),
  visit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)),
  source: Schema.optionalKey(Schema.String),
  medium: Schema.optionalKey(Schema.String),
  campaign: Schema.optionalKey(Schema.String)
})

const decodeScreen = Schema.decodeUnknownOption(Schema.fromJsonString(Screen))

/** Anyone can write a link's tags, so they are cut short and cleaned like an error's words. */
const tagOf = (written: string | undefined): string | undefined =>
  written === undefined || written.trim() === "" ? undefined : scrub(written.trim().toLowerCase()).slice(0, 80)

/** Read without renewing the session: looking at who it is must not keep them signed in. */
const sellerOf = async (request: Request, env: Env): Promise<string | undefined> => {
  const token = cookieOf(request, sessionCookieName)
  if (token === undefined || token === "") {
    return undefined
  }
  const session = await Effect.runPromise(Effect.flatMap(hashApiKey(token), (hash) => findSession(env.DB, hash)))
  return session !== undefined && Date.parse(session.expires_at) > Date.now() ? session.merchant_id : undefined
}

/** Passes on which of Zepay's screens was opened. It always answers the same. */
export const handleScreen = async (request: Request, env: Env): Promise<Response | undefined> => {
  if (request.method !== "POST" || new URL(request.url).pathname !== path) {
    return undefined
  }
  if (!isFromOurPage(request, maxBytes) || reportsTo(env) === undefined || !hasRoom(Date.now())) {
    return done()
  }
  const sent = decodeScreen(await request.text())
  if (Option.isSome(sent)) {
    const { place, screen, visit, medium, campaign } = sent.value
    const source = tagOf(sent.value.source)
    reporterOf(env)(async () => [
      {
        event: "screen.opened",
        severity: "info",
        body: `Opened ${screen} in ${place}${source === undefined ? "" : `, from ${source}`}`,
        attributes: {
          "zepay.place": place,
          "zepay.screen": screen,
          "zepay.visit": visit,
          "zepay.source": source,
          "zepay.medium": tagOf(medium),
          "zepay.campaign": tagOf(campaign),
          "zepay.visitor_country": request.headers.get("cf-ipcountry") ?? undefined,
          "zepay.merchant_id": place === "console" ? await sellerOf(request, env) : undefined
        }
      }
    ])
  }
  return done()
}
