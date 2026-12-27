import { waitUntil } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"
import { roomFor } from "./room.ts"

const AlertSettings = Schema.Struct({ ALERT_WEBHOOK_URL: Schema.NonEmptyString })

const patienceMs = 5000

// A chat webhook takes about sixty messages a minute, and nobody reads more.
const hasAlertRoom = roomFor(20)

const send = async (address: string, text: string): Promise<void> => {
  const response = await fetch(address, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // Without angle brackets no text can call a whole room, as `<!channel>` does.
    body: JSON.stringify({ text: `Zepay: ${text.replaceAll(/[<>]/gu, "")}` }),
    signal: AbortSignal.timeout(patienceMs)
  })
  await response.body?.cancel()
  if (!response.ok) {
    await Effect.runPromise(Effect.logWarning(`the alert address answered ${response.status}`))
  }
}

export const hasAlerts = (env: Env): boolean => Option.isSome(Schema.decodeUnknownOption(AlertSettings)(env))

/** Tells the chat room this copy of Zepay is connected to, if any. It cannot slow down or fail the request. */
export const alertRoom = (env: Env, text: string): void => {
  const settings = Schema.decodeUnknownOption(AlertSettings)(env)
  if (Option.isSome(settings) && hasAlertRoom(Date.now())) {
    waitUntil(send(settings.value.ALERT_WEBHOOK_URL, text).catch(() => undefined))
  }
}

const quietMs = 60 * 60 * 1000
const mostRemembered = 200
const toldAt = new Map<string, number>()

/** The same error is told once an hour by each server. The log service has every one of them. */
export const isNewError = (body: string, now: number): boolean => {
  const last = toldAt.get(body)
  if (last !== undefined && now - last < quietMs) {
    return false
  }
  if (toldAt.size >= mostRemembered) {
    toldAt.clear()
  }
  toldAt.set(body, now)
  return true
}
