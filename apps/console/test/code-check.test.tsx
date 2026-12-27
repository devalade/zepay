import { createMemoryHistory, RouterProvider } from "@tanstack/react-router"
import { QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { ApiError } from "@zepay/sdk/effect"
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { makeRouter } from "#app/router.tsx"
import { makeQueryClient } from "#data/client.ts"
import { demoSession } from "#data/demo.ts"
import type { Session } from "#data/session.ts"
import "./open.tsx"

const refuse = (type: "ConfirmationRequired" | "ConfirmationCodeInvalid") =>
  Effect.fail(
    new ApiError({ type, code: type, message: type, retryable: false, traceId: "trace", attemptId: Option.none(), declineCode: Option.none(), docUrl: "" })
  )

/** A live session: money needs the code 123456 first. */
const openLive = async () => {
  const demo = await Effect.runPromise(demoSession)
  const seen = { sent: 0, confirmed: false, keys: new Set<string | undefined>() }
  const { auth, payouts } = demo.client
  const session: Session = {
    ...demo,
    client: {
      ...demo.client,
      auth: {
        ...auth,
        sendCode: () =>
          Effect.sync(() => {
            seen.sent += 1
            return { sent: true as const }
          }),
        confirm: (code) =>
          Effect.suspend(() => {
            if (code !== "123456") {
              return refuse("ConfirmationCodeInvalid")
            }
            seen.confirmed = true
            return Effect.succeed({ confirmed: true as const })
          })
      },
      payouts: {
        ...payouts,
        create: (payout, key) =>
          Effect.suspend(() => {
            seen.keys.add(key)
            return seen.confirmed ? payouts.create(payout, key) : refuse("ConfirmationRequired")
          })
      }
    }
  }
  const queries = makeQueryClient()
  render(
    <QueryClientProvider client={queries}>
      <RouterProvider router={makeRouter({ session, queries }, createMemoryHistory({ initialEntries: ["/payouts?show=failed"] }))} />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(await screen.findByRole("link", { name: /Fatou Diop/ }))
  await user.click(await screen.findByRole("link", { name: "Send it again" }))
  await user.click(await screen.findByRole("button", { name: /^Send XOF/ }))
  await user.click(await screen.findByRole("button", { name: "Send it" }))
  return { user, seen, check: await screen.findByRole("dialog", { name: "Check your email" }) }
}

describe("the code from the seller's email", () => {
  it("is asked on top of the payout, which then goes by itself", async () => {
    const { user, seen, check } = await openLive()
    const field = within(check).getByRole("textbox", { name: "Code" })
    await user.type(field, "12")
    await user.click(within(check).getByRole("button", { name: "Confirm" }))
    expect(within(check).getByText("Type all 6 digits.")).toBeTruthy()

    await user.clear(field)
    await user.type(field, "999 999{Enter}")
    expect(await within(check).findByText("That code is wrong or has expired.")).toBeTruthy()

    await user.clear(field)
    await user.type(field, "123 456{Enter}")
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Check your email" })).toBeNull())
    expect(await screen.findByText(/is on its way/)).toBeTruthy()
    expect(seen.sent).toBe(1)
    expect(seen.keys.size).toBe(1)
  })

  it("keeps the payout ready when it is closed, and never sends it twice", async () => {
    const { user, seen, check } = await openLive()
    await user.click(within(check).getByRole("button", { name: "Close" }))
    expect(await screen.findByText("This needs the code we email you")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Send it" }))
    expect(await screen.findByRole("dialog", { name: "Check your email" })).toBeTruthy()
    expect(seen.keys.size).toBe(1)
  })
})
