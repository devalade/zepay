const address = "/v1/public/screens"

export type Place = "landing" | "login" | "docs" | "demo" | "console" | "checkout"

/** Holds one visit's screens together. It is forgotten when the tab closes or reloads. */
const visit = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")

/**
 * Tells Zepay's own server which screen was opened, for the log service if
 * there is one. A screen is written with `$id`, never with the ID itself.
 */
export const tellScreen = (place: Place, screen: string): void => {
  navigator.sendBeacon(address, JSON.stringify({ place, screen, visit }))
}
