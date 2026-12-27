import { waitUntil } from "cloudflare:workers"
import { Cause } from "effect"
import { alertRoom, hasAlerts, isNewError } from "./alerts.ts"
import { framesOf, scrub } from "./scrub.ts"
import { hexOf, reporterOf } from "./send.ts"
import type { LogRecord, Report } from "./send.ts"

export interface Fault {
  /** Which part of Zepay failed, such as `api` or `queue`. */
  readonly source: string
  readonly name: string
  readonly message: string
  readonly stack?: string | undefined
  readonly traceId?: string | undefined
}

const messageLimit = 500

export const faultRecord = ({ source, name, message, stack, traceId }: Fault): LogRecord => {
  const kind = scrub(name).slice(0, 100)
  const said = scrub(message).slice(0, messageLimit)
  return {
    event: "error",
    severity: "error",
    body: `${kind} in ${source}: ${said}`,
    traceId,
    attributes: {
      "zepay.source": source,
      "exception.type": kind,
      "exception.message": said,
      "exception.stacktrace": stack === undefined ? undefined : framesOf(stack)
    }
  }
}

const faultOf = (source: string, thrown: unknown, traceId: string | undefined): Fault =>
  thrown instanceof Error
    ? { source, name: thrown.name, message: thrown.message, stack: thrown.stack, traceId }
    : { source, name: "Error", message: String(thrown), traceId }

export const reportThrown = (report: Report, source: string, thrown: unknown, traceId?: string): void => {
  report(async () => [faultRecord(faultOf(source, thrown, traceId))])
}

export const reportCause = (report: Report, source: string, cause: Cause.Cause<unknown>, traceId?: string): void => {
  report(async () => Cause.prettyErrors(cause).map((error) => faultRecord(faultOf(source, error, traceId))))
}

const errorNews = (body: string, traceId: string | undefined): string => {
  const hex = hexOf(traceId)
  return `${body}\nSearch the logs for ${hex === undefined ? "level:error" : `trace:${hex}`}`
}

/**
 * For errors on Zepay's own servers: the log service gets every one, and the
 * chat room gets each new one with what to search for. Errors sent by pages do
 * not come here, because anyone could make those up to fill the room.
 */
export const serverReporterOf = (env: Env): Report => {
  const report = reporterOf(env)
  if (!hasAlerts(env)) {
    return report
  }
  return (records) => {
    const read = records()
    report(() => read)
    waitUntil(
      read
        .then((ready) => {
          for (const { event, body, traceId } of ready) {
            if (event === "error" && isNewError(body, Date.now())) {
              alertRoom(env, errorNews(body, traceId))
            }
          }
        })
        .catch(() => undefined)
    )
  }
}
