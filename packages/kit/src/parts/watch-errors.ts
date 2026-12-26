const address = "/v1/public/page_errors"
const mostPerVisit = 5
const longest = 2000

const kept = (text: string): string => text.slice(0, longest)

const factsOf = (thrown: unknown) =>
  thrown instanceof Error
    ? { name: thrown.name, message: kept(thrown.message), ...(thrown.stack === undefined ? undefined : { stack: kept(thrown.stack) }) }
    : { name: "Error", message: kept(String(thrown)) }

/**
 * Tells Zepay's own server when this page breaks. The server hides what a
 * person typed and passes the rest to the log service, if there is one.
 */
export const watchErrors = (page: "console" | "checkout"): void => {
  let sent = 0
  const tell = (thrown: unknown): void => {
    if (sent >= mostPerVisit) {
      return
    }
    sent += 1
    navigator.sendBeacon(address, JSON.stringify({ page, ...factsOf(thrown) }))
  }
  window.addEventListener("error", (event) => {
    // A picture that did not load also ends here, without an error to tell.
    if (event.error !== null && event.error !== undefined) {
      tell(event.error)
    }
  })
  window.addEventListener("unhandledrejection", (event) => {
    tell(event.reason)
  })
}
