import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { CurrencyMark } from "@zepay/kit/parts/marks"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"

const names = new Intl.DisplayNames(["en"], { type: "currency" })

export interface CurrencySelectProps {
  readonly value: CurrencyCode
  readonly change: (currency: CurrencyCode) => void
  readonly label?: string
  /** Currencies already used elsewhere in the form. */
  readonly taken?: ReadonlySet<CurrencyCode>
}

export const CurrencySelect = ({ value, change, label = "Currency", taken }: CurrencySelectProps) => (
  <Select
    value={value}
    onValueChange={(next) => {
      if (next !== null) {
        change(next)
      }
    }}
  >
    <SelectTrigger aria-label={label} className="w-24 shrink-0">
      <SelectValue>
        {(currency: CurrencyCode) => (
          <>
            <CurrencyMark currency={currency} />
            {currency}
          </>
        )}
      </SelectValue>
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false} align="start" className="w-auto min-w-60">
      {currencyCodes.map((currency) => (
        <SelectItem key={currency} value={currency} disabled={currency !== value && taken?.has(currency) === true}>
          <CurrencyMark currency={currency} />
          {currency}
          <span className="text-muted-foreground">{names.of(currency)}</span>
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)
