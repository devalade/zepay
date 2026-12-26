import type { PublicQuote, PublicQuotePrice } from "@zepay/api-spec"
import type { CheckoutSessionId, CurrencyCode, PriceId, PriceInterval, ProductId } from "@zepay/domain"
import { formatAmount } from "@zepay/domain"
import { CurrencyMark } from "@zepay/kit/parts/marks"
import { Amount } from "@zepay/kit/parts/amount"
import { Checkbox } from "@zepay/kit/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Result } from "effect"
import { useCallback, useState } from "react"
import type { Answer, Gateway } from "#data/gateway.ts"
import { useLoad } from "#data/load.ts"
import { freshForm, usePay } from "#data/pay.ts"
import type { Today } from "#domain/card.ts"
import { emailProblem } from "#domain/email.ts"
import { waysIn } from "#domain/method.ts"
import { TextField } from "#parts/field.tsx"
import { DeadEnd, LoadingPage } from "#parts/loading.tsx"
import { Notice } from "#parts/notice.tsx"
import { Order } from "#parts/order.tsx"
import { Closed, Paid, Waiting } from "#parts/outcome.tsx"
import { Title, TwoSides } from "#parts/page.tsx"
import { PayForm } from "#parts/pay-form.tsx"

const intervalOf = (price: PublicQuotePrice): PriceInterval | undefined => (price.type === "recurring" ? (price.interval ?? "month") : undefined)

const priceName = (price: PublicQuotePrice): string => {
  switch (intervalOf(price)) {
    case "month":
      return "Every month"
    case "year":
      return "Every year"
    case undefined:
      return "Once"
  }
}

interface PriceChoiceProps {
  readonly prices: ReadonlyArray<PublicQuotePrice>
  readonly price: PublicQuotePrice
  readonly pick: (id: PriceId) => void
}

const PriceChoice = ({ prices, price, pick }: PriceChoiceProps) => (
  <fieldset>
    <legend className="mb-2 text-sm font-medium">Pay</legend>
    <div className="divide-y rounded-xl border">
      {prices.map((each) => (
        <label key={each.id} className="flex cursor-pointer items-center gap-3 px-4 py-3 first:rounded-t-xl last:rounded-b-xl has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
          <input type="radio" name="price" value={each.id} checked={each.id === price.id} onChange={() => pick(each.id)} className="accent-primary" />
          <span className="flex-1">{priceName(each)}</span>
          <Amount money={each.amount} />
        </label>
      ))}
    </div>
  </fieldset>
)

const CurrencyChoice = ({ quote, loading, change }: { readonly quote: PublicQuote; readonly loading: boolean; readonly change: (currency: CurrencyCode) => void }) =>
  quote.currencies.length < 2 ? null : (
    <Select
      value={quote.currency}
      onValueChange={(next) => {
        if (next !== null) {
          change(next)
        }
      }}
    >
      <SelectTrigger aria-label="Currency" className="w-26 bg-background" disabled={loading}>
        <SelectValue>
          {(currency: CurrencyCode) => (
            <>
              {loading ? <Spinner /> : <CurrencyMark currency={currency} />}
              {currency}
            </>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="end">
        {quote.currencies.map(({ currency }) => (
          <SelectItem key={currency} value={currency}>
            <CurrencyMark currency={currency} />
            {currency}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

export interface PaymentPageProps {
  readonly gateway: Gateway
  readonly product: ProductId
  readonly currency?: CurrencyCode | undefined
  /** Made by the seller's app for one of its users. */
  readonly checkout?: string | undefined
  readonly today: Today
}

interface PayingProps {
  readonly gateway: Gateway
  readonly checkout: string | undefined
  readonly today: Today
  readonly quote: PublicQuote
  readonly loading: boolean
  readonly change: (currency: CurrencyCode) => void
  readonly notice: ReturnType<typeof Notice>
}

/** What the shopper said yes to. A yes to one is not a yes to the other. */
type Renewal = "charge" | "link"

const renewalOf = (byCard: boolean): Renewal => (byCard ? "charge" : "link")

interface Opened {
  readonly id: CheckoutSessionId
  /** What it was opened for. Something else needs another session. */
  readonly about: string
}

const Paying = ({ gateway, checkout, today, quote, loading, change, notice }: PayingProps) => {
  const { product, sellerName } = quote
  const locked = quote.prices.filter((each) => each.id === quote.checkout?.priceId)
  const prices = locked.length > 0 ? locked : quote.prices
  const [picked, setPicked] = useState<PriceId>()
  const [typed, setTyped] = useState("")
  const [agreed, setAgreed] = useState<Renewal>()
  const [checked, setChecked] = useState(false)
  const [requestKey] = useState(() => crypto.randomUUID())
  const [tries, setTries] = useState(0)
  const [opened, setOpened] = useState<Opened>()

  const price = prices.find((each) => each.id === picked) ?? prices[0] ?? quote.prices[0]
  const interval = intervalOf(price)
  const known = quote.checkout?.email
  const email = known ?? typed.trim()
  const badEmail = emailProblem(email, interval !== undefined)

  const { stage, setStage, pay, check } = usePay({
    gateway,
    start: freshForm,
    session: opened?.id,
    currency: quote.currency,
    restart: () => {
      setOpened(undefined)
      setTries((count) => count + 1)
    }
  })

  const open = async (): Answer<CheckoutSessionId> => {
    const about = [email, price.id, quote.currency].join(" ")
    if (opened?.about === about) {
      return Result.succeed(opened.id)
    }
    const started = await gateway.open(product.id, {
      priceId: price.id,
      currency: quote.currency,
      requestKey: tries === 0 ? requestKey : `${requestKey}:${tries}`,
      ...(email === "" ? undefined : { email }),
      ...(interval === undefined ? undefined : { consentToSaveCard: true }),
      ...(checkout === undefined ? undefined : { checkoutId: checkout })
    })
    return Result.map(started, ({ sessionId }) => {
      setOpened({ id: sessionId, about })
      return sessionId
    })
  }

  const ready = (byCard: boolean): boolean => {
    setChecked(true)
    if (badEmail !== undefined) {
      document.getElementById("email")?.focus()
      return false
    }
    if (interval !== undefined && agreed !== renewalOf(byCard)) {
      document.getElementById("agree")?.focus()
      return false
    }
    return true
  }

  const editing = stage.at === "form"
  const step = () => {
    switch (stage.at) {
      case "paid":
        return <Paid stage={stage} seller={sellerName} go={gateway.go} />
      case "waiting":
        return <Waiting stage={stage} check={check} />
      case "closed":
        return (
          <Closed
            payment={stage.payment}
            check={check}
            again={() => {
              setOpened(undefined)
              setTries((count) => count + 1)
              setStage(freshForm)
            }}
          />
        )
      case "form":
      case "sending":
        if (waysIn(quote.methods, quote.currency).length === 0) {
          return (
            <section role="status">
              <Title inside lead={`${sellerName} cannot take payments yet.`} rest={quote.currencies.length > 1 ? "Try another currency, or ask the seller." : "Ask the seller."} />
            </section>
          )
        }
        return (
          <div className="space-y-5">
            {notice}
            {stage.at === "form" ? <Notice failure={stage.failure} refused={stage.refused} stage="confirm" /> : null}
            <PayForm
              amount={price.amount}
              interval={interval}
              methods={quote.methods}
              today={today}
              sending={stage.at === "sending" || loading}
              ready={ready}
              pay={(chosen) => void pay(chosen, open)}
              terms={(byCard) => {
                if (interval === undefined) {
                  return null
                }
                const renewal = renewalOf(byCard)
                const figure = `${price.amount.currency} ${formatAmount(price.amount.amount, price.amount.currency)}`
                return (
                  <div>
                    <label className="flex cursor-pointer items-start gap-3 text-[13px] text-pretty text-muted-foreground">
                      <Checkbox
                        id="agree"
                        checked={agreed === renewal}
                        onCheckedChange={(ticked) => setAgreed(ticked ? renewal : undefined)}
                        aria-invalid={checked && agreed !== renewal}
                        className="mt-0.5"
                      />
                      <span>
                        {renewal === "charge"
                          ? `${sellerName} may charge me ${figure} every ${interval} until I cancel.`
                          : `${sellerName} will send me a link to pay ${figure} every ${interval} until I cancel.`}
                      </span>
                    </label>
                    {checked && agreed !== renewal ? <p className="mt-2 text-[13px] text-destructive">Tick this box to subscribe.</p> : null}
                  </div>
                )
              }}
            >
              {prices.length > 1 ? <PriceChoice prices={prices} price={price} pick={setPicked} /> : null}
              {known === undefined ? (
                <TextField
                  id="email"
                  label="Email"
                  type="email"
                  autoComplete="email"
                  value={typed}
                  change={setTyped}
                  problem={checked ? badEmail : undefined}
                  hint={interval === undefined ? "Your receipt goes here." : "Your receipts and renewals go here."}
                />
              ) : (
                <p className="text-muted-foreground">
                  Your receipt goes to <span className="font-medium wrap-anywhere text-foreground">{known}</span>.
                </p>
              )}
            </PayForm>
          </div>
        )
    }
  }

  return (
    <TwoSides
      order={
        <Order
          seller={sellerName}
          product={product.name}
          description={product.description}
          pictures={product.images}
          amount={price.amount}
          interval={interval}
          from={price.from}
          currency={editing ? <CurrencyChoice quote={quote} loading={loading} change={change} /> : null}
        />
      }
    >
      <title>{`${product.name} · ${sellerName}`}</title>
      {step()}
    </TwoSides>
  )
}

/** The page behind a product's link: see what it is, pay for it, done. */
export const PaymentPage = ({ gateway, product, currency, checkout, today }: PaymentPageProps) => {
  const [picked, setPicked] = useState(currency)
  const call = useCallback(
    () => gateway.quote(product, { ...(picked === undefined ? undefined : { currency: picked }), ...(checkout === undefined ? undefined : { checkout }) }),
    [gateway, product, picked, checkout]
  )
  const { data, failure, loading } = useLoad(call)
  if (data === undefined) {
    return failure === undefined ? <LoadingPage /> : <DeadEnd failure={failure} />
  }
  return (
    <Paying
      gateway={gateway}
      checkout={checkout}
      today={today}
      quote={data}
      loading={loading}
      change={setPicked}
      notice={failure === undefined ? null : <Notice failure={failure} stage="load" />}
    />
  )
}
