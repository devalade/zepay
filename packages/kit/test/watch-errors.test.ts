import { expect, it, vi } from "vitest"
import { watchErrors } from "../src/parts/watch-errors.ts"

it("tells the server what broke, at most five times a visit", () => {
  const sendBeacon = vi.fn<(url: string, body: string) => boolean>(() => true)
  vi.stubGlobal("navigator", { sendBeacon })
  watchErrors("checkout")
  window.dispatchEvent(new ErrorEvent("error", { error: null }))
  expect(sendBeacon).not.toHaveBeenCalled()
  for (let index = 0; index < 8; index += 1) {
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("x is not a function") }))
  }
  expect(sendBeacon).toHaveBeenCalledTimes(5)
  expect(sendBeacon.mock.calls[0]?.[0]).toBe("/v1/public/page_errors")
  expect(sendBeacon.mock.calls[0]?.[1]).toContain('"name":"TypeError","message":"x is not a function"')
})
