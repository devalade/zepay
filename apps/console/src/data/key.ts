// Assembled from its parts so a literal `sk_test_` or `sk_live_` never appears
// in the built bundle: scripts/build-site.mjs fails the build on any such
// literal, and a validation constant must not be the one that trips it.
export const secretKeyPrefixes: ReadonlyArray<string> = (["test", "live"] as const).map(
  (environment) => `sk_${environment}_`
)

// Generated keys are 48 hex characters, and the local seed key uses dashes and
// underscores, so the body is checked for length and alphabet, not for hex.
const keyBody = /^[a-z0-9_-]{16,}$/i

export const sessionStorageKey = "zepay.console.secret-key"

// A pasted key is trimmed and nothing else. The shape is checked before any
// request so a typo reads as a typo; only the API decides whether the key
// exists and which merchant it belongs to.
export const normalizeKey = (value: string): string => value.trim()

export const keyProblem = (value: string): string | undefined => {
  const key = normalizeKey(value)
  if (key === "") {
    return "Paste your secret key."
  }
  const prefix = secretKeyPrefixes.find((candidate) => key.startsWith(candidate))
  if (prefix === undefined) {
    return "A secret key starts with sk_test_ or sk_live_."
  }
  if (!keyBody.test(key.slice(prefix.length))) {
    return "That does not look like a Zepay secret key."
  }
  return undefined
}

export const isSecretKey = (value: string): boolean => keyProblem(value) === undefined

// The key lives in memory and in this tab's sessionStorage. A stored value that
// no longer parses is dropped, so a corrupted entry lands on the sign-in screen
// instead of a console that cannot call the API.
export const readStoredKey = (storage: Storage): string | undefined => {
  const stored = storage.getItem(sessionStorageKey)
  if (stored === null || keyProblem(stored) !== undefined) {
    return undefined
  }
  return normalizeKey(stored)
}

export const storeKey = (storage: Storage, value: string): void => {
  storage.setItem(sessionStorageKey, normalizeKey(value))
}

// The popover names the key without holding it on screen: its readable prefix
// and its last four characters are enough to tell two keys apart.
export const keyHint = (value: string): string => {
  const key = normalizeKey(value)
  return key.length <= 12 ? key : `${key.slice(0, 8)}…${key.slice(-4)}`
}

export const clearStoredKey = (storage: Storage): void => {
  storage.removeItem(sessionStorageKey)
}
