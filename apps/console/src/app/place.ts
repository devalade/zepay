import type { SessionPlace } from "#data/session.ts"

const configured = import.meta.env.VITE_ZEPAY_BASE_URL?.trim() ?? ""

/** The console is served from the API's own host unless a dev server says otherwise. */
export const place: SessionPlace = {
  baseUrl: configured === "" ? window.location.origin : configured,
  storage: window.sessionStorage
}
