import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode, Money, Price } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Label } from "@zepay/kit/ui/label"
import { Switch } from "@zepay/kit/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { CurrencySelect } from "#parts/currency-select.tsx"
import { noteOf } from "#parts/field.tsx"
import { MoneyInput, sameNumber } from "#parts/money-field.tsx"
import { everyLabel, everyOf, mainAmountOf } from "./product.ts"
import type { Every } from "./product.ts"

interface Row {
  readonly currency: CurrencyCode
  readonly amount: bigint | undefined
}

export interface PriceDraft {
  readonly every: Every
  /** The main currency first, then the currencies the merchant sets by hand. */
  readonly rows: readonly [Row, ...ReadonlyArray<Row>]
  readonly convert: boolean
}

export const emptyPrice = (currency: CurrencyCode): PriceDraft => ({ every: "once", rows: [{ currency, amount: undefined }], convert: true })

export const draftOf = (price: Price): PriceDraft => {
  const main = mainAmountOf(price)
  return {
    every: everyOf(price),
    rows: [
      { currency: price.mainCurrency, amount: main?.amount },
      ...price.currencyPrices.flatMap((entry) => (entry.amount.currency === price.mainCurrency ? [] : [entry.amount]))
    ],
    convert: price.convertOtherCurrencies
  }
}

const isPriced = (row: Row): row is Money => row.amount !== undefined && row.amount > 0n

/** The amounts, once every one of them is above zero. */
export const moneysOf = ({ rows: [main, ...others] }: PriceDraft): readonly [Money, ...ReadonlyArray<Money>] | undefined =>
  isPriced(main) && others.every(isPriced) ? [main, ...others.filter(isPriced)] : undefined

export const everyRequestOf = (every: Every) =>
  every === "once" ? ({ type: "one_time" } as const) : ({ type: "recurring", interval: every } as const)

export interface PriceFieldsProps {
  readonly draft: PriceDraft
  readonly change: (draft: PriceDraft) => void
  /** Marks what is missing, once the merchant tried to save. */
  readonly checked: boolean
  /** How often a price is charged cannot change once it exists: people already pay it. */
  readonly fixed?: boolean
  readonly autoFocus?: boolean
}

const everies = ["once", "month", "year"] as const

export const PriceFields = ({ draft, change, checked, fixed = false, autoFocus = false }: PriceFieldsProps) => {
  const [main, ...others] = draft.rows
  const taken = new Set(draft.rows.map((row) => row.currency))
  const free = currencyCodes.find((currency) => !taken.has(currency))
  const setOther = (index: number, row: Row | undefined) =>
    change({ ...draft, rows: [main, ...others.flatMap((entry, at) => (at === index ? (row === undefined ? [] : [row]) : [entry]))] })
  const wrong = (row: Row): boolean => checked && !isPriced(row)
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="price">Price</Label>
        <div className="flex gap-2">
          <CurrencySelect value={main.currency} taken={taken} change={(currency) => change({ ...draft, rows: [{ currency, amount: sameNumber(main.amount, main.currency, currency) }, ...others] })} />
          <MoneyInput
            id="price"
            autoFocus={autoFocus}
            currency={main.currency}
            value={main.amount}
            invalid={wrong(main)}
            change={(amount) => change({ ...draft, rows: [{ ...main, amount }, ...others] })}
          />
        </div>
        {wrong(main) ? (
          <p id={noteOf("price")} className="text-[13px] text-destructive">
            Enter a price above zero.
          </p>
        ) : null}
        {fixed ? null : (
          <Tabs value={draft.every} onValueChange={(every: Every) => change({ ...draft, every })}>
            <TabsList aria-label="How often" className="w-full">
              {everies.map((every) => (
                <TabsTrigger key={every} value={every} className="text-[13px]">
                  {everyLabel[every]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
      </div>
      {others.length === 0 ? null : (
        <div className="space-y-2">
          <p className="text-sm font-medium">In other currencies</p>
          {others.map((row, index) => (
            <div key={row.currency} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <CurrencySelect
                  label={`Currency ${index + 2}`}
                  value={row.currency}
                  taken={taken}
                  change={(currency) => setOther(index, { currency, amount: sameNumber(row.amount, row.currency, currency) })}
                />
                <MoneyInput
                  id={`price-${row.currency}`}
                  label={`Price in ${row.currency}`}
                  currency={row.currency}
                  value={row.amount}
                  invalid={wrong(row)}
                  change={(amount) => setOther(index, { ...row, amount })}
                />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove the ${row.currency} price`} onClick={() => setOther(index, undefined)}>
                  <Icon icon={Cancel01Icon} />
                </Button>
              </div>
              {wrong(row) ? (
                <p id={noteOf(`price-${row.currency}`)} className="text-[13px] text-destructive">
                  Enter a price above zero, or remove it.
                </p>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {free === undefined ? null : (
        <Button type="button" variant="outline" size="sm" onClick={() => change({ ...draft, rows: [main, ...others, { currency: free, amount: undefined }] })}>
          <Icon icon={Add01Icon} />
          Set a price in another currency
        </Button>
      )}
      <div className="flex items-start justify-between gap-6 rounded-xl border px-3.5 py-3">
        <Label htmlFor="convert" className="block leading-snug font-normal">
          Let shoppers pay in their own currency
          <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">They pay the rate of the day. The prices you set above stay as they are.</span>
        </Label>
        <Switch id="convert" checked={draft.convert} onCheckedChange={(convert) => change({ ...draft, convert })} className="mt-0.5" />
      </div>
    </div>
  )
}
