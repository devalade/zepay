import type { Money, PriceInterval } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { cn } from "cn"
import { useState } from "react"
import type { ReactNode } from "react"

export interface OrderProps {
  readonly seller: string
  readonly product: string
  readonly description?: string | undefined
  readonly pictures: ReadonlyArray<string>
  readonly amount: Money | undefined
  readonly interval?: PriceInterval | undefined
  /** The seller's own price, when the shopper pays it in another currency. */
  readonly from?: Money | undefined
  /** Where the shopper changes the currency. */
  readonly currency?: ReactNode
}

const Gallery = ({ pictures, product }: { readonly pictures: ReadonlyArray<string>; readonly product: string }) => {
  const [shown, setShown] = useState(0)
  const [cover] = pictures
  const picture = pictures[shown] ?? cover
  return picture === undefined ? null : (
    <div className="space-y-2.5">
      <img src={picture} alt={product} decoding="async" className="aspect-[4/3] w-full rounded-xl bg-background object-cover shadow-sheet" />
      {pictures.length === 1 ? null : (
        <div role="group" aria-label="Pictures" className="flex gap-2">
          {pictures.map((url, index) => (
            <button
              key={url}
              type="button"
              aria-label={`Picture ${index + 1} of ${pictures.length}`}
              aria-pressed={index === shown}
              onClick={() => setShown(index)}
              className={cn(
                "size-14 cursor-pointer overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                index === shown ? "border-primary" : "border-transparent opacity-70 hover:opacity-100"
              )}
            >
              <img src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** What is bought, from whom, and for how much. */
export const Order = ({ seller, product, description, pictures, amount, interval, from, currency }: OrderProps) => {
  const [cover] = pictures
  const about = description !== undefined || pictures.length > 1
  return (
    <>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[22px] leading-[1.2] font-medium tracking-[-0.02em] text-balance break-words md:text-[26px]">
            <span className="block">{product}</span>
            <span className="block text-faint">{seller}</span>
          </h1>
        </div>
        {cover === undefined ? null : <img src={cover} alt="" decoding="async" className="size-16 shrink-0 rounded-xl bg-background object-cover shadow-sheet md:hidden" />}
      </div>
      {amount === undefined ? null : (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
            <p className="flex items-baseline gap-2">
              <Amount money={amount} size="xl" />
              {interval === undefined ? null : <span className="text-muted-foreground">every {interval}</span>}
            </p>
            {currency}
          </div>
          {from === undefined ? null : (
            <p className="mt-2 text-[13px] text-muted-foreground">
              <Amount money={from} className="text-[13px] font-normal" /> at today’s rate
            </p>
          )}
        </div>
      )}
      <div className="hidden space-y-5 md:block">
        <Gallery pictures={pictures} product={product} />
        {description === undefined ? null : <p className="text-pretty whitespace-pre-line text-muted-foreground">{description}</p>}
      </div>
      {about ? (
        <details className="group md:hidden">
          <summary className="w-fit cursor-pointer list-none rounded-md text-[13px] font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">About this product</span>
            <span className="hidden group-open:inline">Show less</span>
          </summary>
          <div className="mt-4 space-y-4">
            {description === undefined ? null : <p className="text-pretty whitespace-pre-line text-muted-foreground">{description}</p>}
            {pictures.length > 1 ? <Gallery pictures={pictures} product={product} /> : null}
          </div>
        </details>
      ) : null}
    </>
  )
}
