const address = "/v1/public/screens"

export type Place = "landing" | "login" | "docs" | "demo" | "console" | "checkout"

/** Holds one visit's screens together. It is forgotten when the tab closes or reloads. */
const visit = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")

export interface Arrival {
  readonly source?: string
  readonly medium?: string
  readonly campaign?: string
}

const hostOf = (referrer: string): string | undefined =>
  URL.canParse(referrer) ? new URL(referrer).hostname.replace(/^www\./u, "") : undefined

/**
 * Where a visit came from: the tags in the link, or else the site that held
 * it. Only that site's name is kept, never the page. Moving between Zepay's own
 * pages is no arrival.
 */
export const arrivalOf = (referrer: string, address: string): Arrival | undefined => {
  const { hostname, searchParams } = new URL(address)
  const tag = (name: string) => searchParams.get(name) ?? undefined
  const tagged = tag("utm_source") ?? tag("ref")
  const host = hostOf(referrer)
  if (tagged === undefined && host === hostname.replace(/^www\./u, "")) {
    return undefined
  }
  const medium = tag("utm_medium")
  const campaign = tag("utm_campaign")
  return {
    source: tagged ?? host ?? "direct",
    ...(medium === undefined ? undefined : { medium }),
    ...(campaign === undefined ? undefined : { campaign })
  }
}

// Read at once: the console tidies its address before the first screen opens.
let arrival = arrivalOf(document.referrer, window.location.href)

/**
 * Tells Zepay's own server which screen was opened, for the log service if
 * there is one. A screen is written with `$id`, never with the ID itself.
 */
export const tellScreen = (place: Place, screen: string): void => {
  navigator.sendBeacon(address, JSON.stringify({ place, screen, visit, ...arrival }))
  arrival = undefined
}
