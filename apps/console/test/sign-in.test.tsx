import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SignIn } from "#app/SignIn.tsx"
import { inboxOf } from "#data/inbox.ts"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const answering = (status: number, body: unknown) => {
  const asked = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal("fetch", asked)
  return asked
}

const ask = async (email: string) => {
  const user = userEvent.setup()
  render(<SignIn linkInvalid={false} />)
  await user.type(screen.getByLabelText("Email"), `${email}{Enter}`)
  return user
}

describe("signing in by email", () => {
  it("asks for a whole address before it sends anything", async () => {
    const asked = answering(200, { sent: true })
    await ask("awa@boutique")
    expect(screen.getByRole("alert").textContent).toBe("Enter an email address like you@company.com.")
    expect(asked).not.toHaveBeenCalled()
  })

  it("says where the link went, opens that inbox, and lets the email be changed", async () => {
    answering(200, { sent: true })
    const user = await ask("awa@gmail.com")
    expect(await screen.findByText("Check your inbox.")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open Gmail" }).getAttribute("href")).toBe("https://mail.google.com/")
    expect(screen.getByRole("button", { name: /^Send it again in/ })).toHaveProperty("disabled", true)
    await user.click(screen.getByRole("button", { name: "Use a different email" }))
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "awa@gmail.com")
  })

  it("says what to do after too many links", async () => {
    answering(429, {
      error: { type: "RateLimited", code: "rate_limited", message: "Too many requests.", retryable: true, trace_id: "trace", doc_url: "https://zepay.dev/docs/errors#rate_limited" }
    })
    await ask("awa@gmail.com")
    expect((await screen.findByRole("alert")).textContent).toMatch(/^You asked for too many links\./)
  })

  it("tells someone with a dead link to ask for a new one", () => {
    render(<SignIn linkInvalid />)
    expect(screen.getByRole("alert").textContent).toMatch(/^That sign-in link was used already/)
  })
})

it("knows an inbox by the end of the address only", () => {
  expect(inboxOf("Awa@Hotmail.fr")?.name).toBe("Outlook")
  expect(inboxOf("gmail.com@boutique.example")).toBeUndefined()
})
