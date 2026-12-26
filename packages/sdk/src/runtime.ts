interface HostProcess {
  readonly env?: { readonly [name: string]: string | undefined }
  readonly emitWarning?: (message: string, options: { readonly type: string; readonly detail: string }) => void
}

declare const process: HostProcess | undefined

const host = (): HostProcess | undefined => (typeof process === "object" ? process : undefined)

/** Blank counts as not set, which is what an empty line in an .env file means. */
export const setting = (given: string | undefined, name: string): string | undefined => {
  const value = (given ?? host()?.env?.[name])?.trim()
  return value === "" ? undefined : value
}

/** True in a web page and in a React Native app: places where anyone can read a key. */
export const isShopperDevice = (): boolean =>
  ("window" in globalThis && "document" in globalThis) ||
  ("navigator" in globalThis && globalThis.navigator.product === "ReactNative")

/** Shows a problem in the server's own output, where there is one. */
export const warn = (message: string, detail: string): void => {
  host()?.emitWarning?.(message, { type: "ZepayWarning", detail })
}
