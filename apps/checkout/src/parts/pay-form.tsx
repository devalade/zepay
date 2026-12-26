import type { PaymentMethodKind } from "@zepay/api-spec"
import type { MobileMoneyProvider, Money, PaymentMethod, PriceInterval } from "@zepay/domain"
import { formatAmount, mobileMoneyProvidersFor } from "@zepay/domain"
import { BrandMark, MethodMark, PayMark } from "@zepay/kit/parts/marks"
import { Button } from "@zepay/kit/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { cardBrandOf, cardPayload, cardProblems, emptyCard, groupedNumber, typedInto } from "#domain/card.ts"
import type { CardDraft, CardField, CardProblems, Today } from "#domain/card.ts"
import { methodText, networkName, phoneExample, phoneProblem, wayName, waysIn } from "#domain/method.ts"
import type { Way } from "#domain/method.ts"
import type { Chosen } from "#data/pay.ts"
import { Field, TextField } from "./field.tsx"

const WayChoice = ({ ways, way, change }: { readonly ways: ReadonlyArray<Way>; readonly way: Way; readonly change: (way: Way) => void }) => (
  <fieldset>
    <legend className="mb-2 text-sm font-medium">Pay with</legend>
    <div className="flex gap-2">
      {ways.map((each) => (
        <label
          key={each}
          className="flex h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-2 text-[13px] font-medium whitespace-nowrap text-muted-foreground has-checked:border-primary has-checked:bg-accent has-checked:text-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
        >
          <input type="radio" name="way" value={each} checked={each === way} onChange={() => change(each)} className="sr-only" />
          <PayMark id={each} className="max-[359px]:hidden" />
          {wayName(each)}
        </label>
      ))}
    </div>
  </fieldset>
)

interface CardFieldsProps {
  readonly card: CardDraft
  readonly problems: CardProblems
  readonly change: (card: CardDraft) => void
}

const CardFields = ({ card, problems, change }: CardFieldsProps) => {
  const type = (field: CardField) => (value: string) => change({ ...card, [field]: typedInto(field, value) })
  return (
    <>
      <TextField
        id="card-number"
        label="Card number"
        inputMode="numeric"
        autoComplete="cc-number"
        placeholder="1234 1234 1234 1234"
        value={groupedNumber(card.number)}
        problem={problems.number}
        change={type("number")}
        end={cardBrandOf(card.number)}
        className="tnum pr-24"
      />
      <div className="grid grid-cols-2 items-start gap-3">
        <TextField id="card-expiry" label="Expires" inputMode="numeric" autoComplete="cc-exp" placeholder="MM/YY" value={card.expiry} problem={problems.expiry} change={type("expiry")} className="tnum" />
        <TextField id="card-cvc" label="Security code" inputMode="numeric" autoComplete="cc-csc" placeholder="CVC" value={card.cvc} problem={problems.cvc} change={type("cvc")} className="tnum" />
      </div>
      <TextField id="card-holder" label="Name on card" autoComplete="cc-name" value={card.holder} change={type("holder")} />
    </>
  )
}

interface WalletFieldsProps {
  readonly networks: ReadonlyArray<MobileMoneyProvider>
  readonly network: MobileMoneyProvider | undefined
  readonly pick: (network: MobileMoneyProvider) => void
  readonly missing: boolean
  readonly phone: string
  readonly phoneProblem: string | undefined
  readonly example: string
  readonly type: (phone: string) => void
}

const WalletFields = ({ networks, network, pick, missing, phone, phoneProblem: problem, example, type }: WalletFieldsProps) => (
  <>
    <Field id="network" label="Network" problem={missing ? "Pick your network." : undefined}>
      <Select
        value={network ?? null}
        onValueChange={(next: MobileMoneyProvider | null) => {
          if (next !== null) {
            pick(next)
          }
        }}
      >
        <SelectTrigger id="network" aria-invalid={missing} className="w-full">
          <SelectValue>
            {(shown: MobileMoneyProvider | null) =>
              shown === null ? (
                <span className="text-muted-foreground">Pick your network</span>
              ) : (
                <>
                  <BrandMark brand={shown} />
                  {networkName(shown)}
                </>
              )
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {networks.map((each) => (
            <SelectItem key={each} value={each}>
              <BrandMark brand={each} />
              {networkName(each)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
    <TextField id="phone" label="Phone number" type="tel" inputMode="tel" autoComplete="tel" placeholder={example} value={phone} problem={problem} hint="We send a request to this phone." change={type} className="tnum" />
  </>
)

export interface PayFormProps {
  readonly amount: Money
  readonly interval?: PriceInterval | undefined
  readonly methods: ReadonlyArray<PaymentMethodKind>
  /** The seller already set how this payment is made. */
  readonly preset?: PaymentMethod | undefined
  readonly today: Today
  readonly sending: boolean
  /** The email, above the way to pay. */
  readonly children?: ReactNode
  /** What the shopper agrees to, just above the button. Only a card renews by itself; anyone else is sent a link each time. */
  readonly terms?: (byCard: boolean) => ReactNode
  /** False when something outside this form is wrong. */
  readonly ready?: (byCard: boolean) => boolean
  readonly pay: (chosen: Chosen) => void
}

const focusOn = (id: string) => document.getElementById(id)?.focus()

const fieldIds: ReadonlyArray<readonly [CardField, string]> = [
  ["number", "card-number"],
  ["expiry", "card-expiry"],
  ["cvc", "card-cvc"]
]

export const PayForm = ({ amount, interval, methods, preset, today, sending, children, terms, ready, pay }: PayFormProps) => {
  const ways = waysIn(methods, amount.currency)
  const [picked, setPicked] = useState<Way>()
  const [card, setCard] = useState(emptyCard)
  const [network, setNetwork] = useState<MobileMoneyProvider>()
  const [phone, setPhone] = useState("")
  const [checked, setChecked] = useState(false)

  const way = ways.find((each) => each === picked) ?? ways[0]
  const byCard = (preset?._tag ?? way) === "card"
  const networks = mobileMoneyProvidersFor(amount.currency)
  const wallet = networks.length === 1 ? networks[0] : networks.find((each) => each === network)
  const problems: CardProblems = checked ? cardProblems(card, today) : {}

  /** The way to pay with everything it needs, or else the first field that is wrong gets the cursor. */
  const chosenOf = (): Chosen | undefined => {
    if (preset !== undefined) {
      return { way: "preset", method: preset }
    }
    switch (way) {
      case "card": {
        const payload = cardPayload(card, today)
        if (payload === undefined) {
          const wrong = cardProblems(card, today)
          focusOn(fieldIds.find(([field]) => wrong[field] !== undefined)?.[1] ?? "card-number")
          return undefined
        }
        return { way, card: payload }
      }
      case "mobile_money":
        if (wallet === undefined || phoneProblem(phone) !== undefined) {
          focusOn(wallet === undefined ? "network" : "phone")
          return undefined
        }
        return { way, network: wallet, phoneNumber: phone.trim() }
      case "bank_transfer":
        return { way }
      case undefined:
        return undefined
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (sending) {
      return
    }
    setChecked(true)
    const allowed = ready === undefined || ready(byCard)
    const chosen = allowed ? chosenOf() : undefined
    if (chosen !== undefined) {
      pay(chosen)
    }
  }

  const figure = `${amount.currency} ${formatAmount(amount.amount, amount.currency)}`
  return (
    <form noValidate onSubmit={submit} className="space-y-5">
      {children}
      {preset === undefined ? null : (
        <p className="flex items-center gap-2.5 rounded-xl border px-4 py-3">
          <MethodMark method={preset} />
          <span className="min-w-0 break-words">You pay with {methodText(preset)}.</span>
        </p>
      )}
      {preset === undefined && way !== undefined && ways.length > 1 ? (
        <WayChoice
          ways={ways}
          way={way}
          change={(next) => {
            setPicked(next)
            setChecked(false)
          }}
        />
      ) : null}
      {preset === undefined && way === "card" ? <CardFields card={card} problems={problems} change={setCard} /> : null}
      {preset === undefined && way === "mobile_money" ? (
        <WalletFields
          networks={networks}
          network={wallet}
          pick={setNetwork}
          missing={checked && wallet === undefined}
          phone={phone}
          phoneProblem={checked ? phoneProblem(phone) : undefined}
          example={phoneExample(amount.currency)}
          type={setPhone}
        />
      ) : null}
      {preset === undefined && way === "bank_transfer" ? <p className="text-pretty text-muted-foreground">Next, you see where to send the money.</p> : null}
      {terms?.(byCard)}
      <Button type="submit" className="w-full" disabled={sending}>
        {sending ? <Spinner /> : null}
        {interval === undefined ? `Pay ${figure}` : `Subscribe for ${figure} every ${interval}`}
      </Button>
    </form>
  )
}
