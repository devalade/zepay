import type { PublicCheckoutRequest, PublicQuote } from "@zepay/api-spec"
import { ConnectorDeclined, ConnectorTimeout } from "@zepay/domain"
import type { ConnectorError, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { RequestFailed } from "@zepay/sdk/effect"
import { screen, waitFor } from "@testing-library/react"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import type { Answer, Gateway } from "#data/gateway.ts"
import { block, decline, fixtureGateway, fixturePayments, summaryWith, tokenizedCard, viewOf } from "./fixture.ts"
import { fillCard, openPage, payButton } from "./open.tsx"
import type { User } from "./open.tsx"

const yes = <A,>(value: A): Answer<A> => Promise.resolve(Result.succeed(value))
const offline = Result.fail(new RequestFailed({ reason: "transport", message: "offline" }))
const base = fixtureGateway()

const quoteWith = (change: (quote: PublicQuote) => PublicQuote): Pick<Gateway, "quote"> => ({
  quote: async (...asked) => Result.map(await base.quote(...asked), change)
})

const recording = () => {
  const requests: Array<PublicCheckoutRequest> = []
  const open: Gateway["open"] = (product, request) => {
    requests.push(request)
    return base.open(product, request)
  }
  return { requests, open }
}

const subscribe = async (user: User, email = "ada@example.test") => {
  await fillCard(user)
  await user.type(screen.getByLabelText("Email"), email)
  await user.click(screen.getByRole("checkbox"))
  await user.click(payButton())
}

const endedWith = (error: ConnectorError): PaymentIntent => ({
  ...fixturePayments.mobile,
  state: "failed",
  attempts: fixturePayments.mobile.attempts.map((attempt) => ({ ...attempt, error }))
})

describe("paying on a product's page", () => {
  it("asks for what is missing before it calls anyone", async () => {
    const { requests, open } = recording()
    const user = openPage({ open })
    await user.click(await screen.findByRole("button", { name: /^Subscribe/u }))
    expect(screen.getByText("Enter your email. Your renewals are sent there.")).toBeTruthy()
    expect(screen.getByText("Enter the card number.")).toBeTruthy()
    expect(screen.getByText("Tick this box to subscribe.")).toBeTruthy()
    expect(document.activeElement?.id).toBe("email")
    expect(requests).toHaveLength(0)
  })

  it("promises a link instead of a charge when it is not a card, and asks again after a change", async () => {
    const user = openPage({}, { currency: "XOF" })
    await user.click(await screen.findByRole("checkbox", { name: /may charge me XOF [\d,]+ every month until I cancel\.$/u }))
    for (const name of ["Mobile money", "Bank"]) {
      await user.click(screen.getByRole("radio", { name }))
      expect(screen.getByRole("checkbox", { name: /will send me a link to pay XOF [\d,]+ every month until I cancel\.$/u }).getAttribute("aria-checked")).toBe("false")
    }
    await user.click(screen.getByRole("checkbox"))
    await user.click(screen.getByRole("radio", { name: "Card" }))
    await user.click(payButton())
    expect(screen.getByText("Tick this box to subscribe.")).toBeTruthy()
  })

  it("pays, then says so and gives the receipt address", async () => {
    const user = openPage({ session: () => yes(viewOf(fixturePayments.paid, summaryWith())) })
    await subscribe(user)
    expect(await screen.findByRole("heading", { name: /NGN 1,050\.00 paid/u })).toBeTruthy()
    expect(await screen.findByText("ada@example.test")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Manage subscription" })).toBeTruthy()
  })

  it("goes on in the same session after a lost connection", async () => {
    const { requests, open } = recording()
    let kept = 0
    const user = openPage({
      open,
      keepCard: () => {
        kept += 1
        return kept === 1 ? Promise.resolve(offline) : yes({ id: tokenizedCard })
      }
    })
    await subscribe(user)
    expect(await screen.findByText("We could not reach the payment service")).toBeTruthy()
    await user.click(payButton())
    expect(await screen.findByRole("heading", { name: /paid/u })).toBeTruthy()
    expect(requests).toHaveLength(1)
  })

  it("opens another session, under the same key, when the email changes", async () => {
    const { requests, open } = recording()
    const user = openPage({ open, keepCard: () => Promise.resolve(offline) })
    await subscribe(user)
    await screen.findByRole("alert")
    await user.clear(screen.getByLabelText("Email"))
    await user.type(screen.getByLabelText("Email"), "grace@example.test")
    await user.click(payButton())
    await waitFor(() => expect(requests.map((request) => request.email)).toEqual(["ada@example.test", "grace@example.test"]))
    expect(requests[0]?.requestKey).toBe(requests[1]?.requestKey)
  })

  it("pays again after a refusal, as a new payment", async () => {
    const { requests, open } = recording()
    let confirmed = 0
    const user = openPage({
      open,
      confirm: () => {
        confirmed += 1
        return confirmed === 1 ? Promise.resolve(Result.fail(decline)) : yes(fixturePayments.paid)
      },
      session: () =>
        yes(viewOf(confirmed === 1 ? endedWith(new ConnectorDeclined({ declineCode: "insufficient_funds", rawCode: "51", rawMessage: "Not enough funds" })) : fixturePayments.paid, summaryWith()))
    })
    await subscribe(user)
    expect(await screen.findByText("You were not charged. Try again, or pay another way.")).toBeTruthy()
    expect(screen.getByText("Not enough money in this MTN account")).toBeTruthy()
    await user.click(payButton())
    expect(await screen.findByRole("heading", { name: /paid/u })).toBeTruthy()
    expect(requests).toHaveLength(2)
    expect(requests[0]?.requestKey).not.toBe(requests[1]?.requestKey)
  })

  it("offers another way to pay, not another try, when a security check stopped the card", async () => {
    const user = openPage({
      confirm: () => Promise.resolve(Result.fail(block)),
      session: () => yes(viewOf({ ...fixturePayments.card, state: "failed" }, summaryWith()))
    })
    await subscribe(user)
    expect(await screen.findByText(/You were not charged\. Pay another way, or contact the seller\./u)).toBeTruthy()
    expect(screen.queryByText(/Try again/u)).toBeNull()
    expect(screen.getByRole("radio", { name: "Bank" })).toBeTruthy()
  })

  it("offers no second try when the first may have charged, only another look", async () => {
    const user = openPage({
      confirm: () => Promise.resolve(Result.fail(decline)),
      session: () => yes(viewOf(endedWith(new ConnectorTimeout()), summaryWith()))
    })
    await subscribe(user)
    expect(await screen.findByRole("button", { name: "Check again" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^(?:Pay|Subscribe|Try again)/u })).toBeNull()
  })
})

describe("mobile money", () => {
  const oneTime = quoteWith((quote) => {
    const [first] = quote.prices
    return { ...quote, prices: [{ id: first.id, type: "one_time", amount: first.amount, source: "set" }] }
  })

  it("sends the network and the number, then waits for the phone", async () => {
    const methods: Array<PaymentMethod> = []
    const user = openPage(
      {
        ...oneTime,
        confirm: (_session, method) => {
          methods.push(method)
          return yes(fixturePayments.mobile)
        }
      },
      { currency: "XOF" }
    )
    await user.click(await screen.findByRole("radio", { name: "Mobile money" }))
    await user.click(payButton())
    expect(screen.getByText("Pick your network.")).toBeTruthy()
    await user.click(screen.getByRole("combobox", { name: "Network" }))
    await user.click(await screen.findByRole("option", { name: "Moov Money" }))
    await user.type(screen.getByLabelText("Phone number"), "+229 01 97 12 34 56")
    await user.click(payButton())
    expect(await screen.findByRole("heading", { name: /Say yes on your phone/u })).toBeTruthy()
    expect(methods).toEqual([{ _tag: "mobile_money", provider: "moov", phoneNumber: "+229 01 97 12 34 56" }])
  })

  it("does not offer it in a currency without a network", async () => {
    openPage({ quote: async (product) => Result.map(await base.quote(product, { currency: "USD" }), (quote) => ({ ...quote, methods: ["card", "mobile_money", "bank_transfer"] })) })
    await screen.findByLabelText("Card number")
    expect(screen.queryByRole("radio", { name: "Mobile money" })).toBeNull()
  })
})

describe("a checkout made by the seller's app", () => {
  it("knows the shopper and the price, and ties the payment to them", async () => {
    const { requests, open } = recording()
    const user = openPage(
      { ...quoteWith((quote) => ({ ...quote, checkout: { email: "awa@boutique.test", priceId: quote.prices[0].id } })), open },
      { checkout: "co_1" }
    )
    await fillCard(user)
    expect(screen.getByText("awa@boutique.test")).toBeTruthy()
    expect(screen.queryByLabelText("Email")).toBeNull()
    expect(screen.queryByRole("radio", { name: /Every year/u })).toBeNull()
    await user.click(screen.getByRole("checkbox"))
    await user.click(payButton())
    await waitFor(() => expect(requests[0]).toMatchObject({ checkoutId: "co_1", email: "awa@boutique.test" }))
  })

  it("leads back to the shop once paid", async () => {
    const user = openPage({ session: () => yes(viewOf(fixturePayments.paid, { ...summaryWith(), returnUrl: "https://shop.test/thanks?payment_id=pay_1" })) })
    await subscribe(user)
    const back = await screen.findByRole("link", { name: "Back to Ogunlesi & Sons Trading Company" })
    expect(back.getAttribute("href")).toBe("https://shop.test/thanks?payment_id=pay_1")
  })

  it("never follows an address that is not a web page", async () => {
    const user = openPage({ session: () => yes(viewOf(fixturePayments.paid, { ...summaryWith(), returnUrl: "javascript:alert(1)" })) })
    await subscribe(user)
    expect(await screen.findByText("ada@example.test")).toBeTruthy()
    expect(screen.queryByRole("link", { name: /^Back to/u })).toBeNull()
  })
})

describe("a bank with its own page", () => {
  it("takes the shopper there", async () => {
    const visited: Array<string> = []
    const user = openPage({
      confirm: () => yes(fixturePayments.redirect),
      go: (address) => {
        visited.push(address)
      }
    })
    await subscribe(user)
    await waitFor(() => expect(visited).toEqual(["https://bank.example.com/verify/3ds?state=fixture"]))
    expect(screen.getByRole("link", { name: "Continue" })).toBeTruthy()
  })
})

it("says when the seller has no way to be paid", async () => {
  openPage(quoteWith((quote) => ({ ...quote, methods: [] })))
  expect(await screen.findByRole("heading", { name: /cannot take payments yet/u })).toBeTruthy()
  expect(screen.queryByRole("button", { name: /^(?:Pay|Subscribe)/u })).toBeNull()
})
