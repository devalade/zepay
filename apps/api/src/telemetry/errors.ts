import { Cause } from "effect"
import { framesOf, scrub } from "./scrub.ts"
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
