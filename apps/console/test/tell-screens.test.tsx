import { act, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { tellScreens } from "#app/tell-screens.ts"
import { openAt } from "./open.tsx"

it("tells each page and record once, without its ID or what was searched", async () => {
  const sendBeacon = vi.fn<(url: string, body: string) => boolean>(() => true)
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: sendBeacon })
  const { router, user } = await openAt("/products")
  const stop = tellScreens(router, "demo")
  await act(() => router.navigate({ to: "/payments" }))
  await act(() => router.navigate({ to: "/payments", search: { q: "adaeze" } }))
  await user.click(await screen.findByRole("link", { name: /Adaeze Okafor/ }))
  await waitFor(() => expect(sendBeacon).toHaveBeenCalledTimes(2))
  stop()
  const told = sendBeacon.mock.calls.map(([, body]) => body).join()
  expect(told).toContain('"screen":"/payments"')
  expect(told).toContain('"screen":"/payments/$id"')
  expect(told).not.toContain("adaeze")
  expect(told).not.toContain("pay_")
})
