import { Add01Icon, ArrowUpRight01Icon, Cancel01Icon, Delete02Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons"
import type { ProductView } from "@zepay/api-spec"
import type { CurrencyCode, Price } from "@zepay/domain"
import { formatMoney } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { CurrencyMark } from "@zepay/kit/parts/marks"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { cn } from "cn"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { count } from "#domain/words.ts"
import { Confirm } from "#parts/confirm.tsx"
import { CopyButton } from "#parts/copy.tsx"
import { pictureAddress } from "#parts/cover.tsx"
import { Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { Status } from "#parts/status.tsx"
import { EditProduct, PriceForm } from "./ProductForms.tsx"
import { howOften, linkOf, mainAmountOf } from "./product.ts"

type Doing =
  | { readonly _tag: "edit" }
  | { readonly _tag: "add_price" }
  | { readonly _tag: "change_price"; readonly price: Price }
  | { readonly _tag: "remove_price"; readonly price: Price }
  | { readonly _tag: "stop" }

const PriceRow = ({ price, only, act }: { readonly price: Price; readonly only: boolean; readonly act: (doing: Doing) => void }) => {
  const main = mainAmountOf(price)
  const others = price.currencyPrices.filter((entry) => entry.amount.currency !== price.mainCurrency)
  return (
    <li className="flex items-start justify-between gap-3 border-t py-3">
      <div className="min-w-0">
        <p className="flex items-baseline gap-1.5">
          {main === undefined ? null : <Amount money={main} />}
          <span className="text-[13px] text-muted-foreground">{howOften(price)}</span>
        </p>
        {others.length === 0 ? null : (
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            {others.map(({ amount }) => (
              <span key={amount.currency} className="tnum flex items-center gap-1.5 whitespace-nowrap">
                <CurrencyMark currency={amount.currency} />
                {formatMoney(amount)}
              </span>
            ))}
          </p>
        )}
        <p className="mt-1 text-[12px] text-small">{price.convertOtherCurrencies ? "Other currencies at today's rate" : `Only in ${price.currencyPrices.map((entry) => entry.amount.currency).join(", ")}`}</p>
      </div>
      <div className="flex shrink-0 gap-0.5">
        <Button variant="ghost" size="icon-sm" aria-label={`Change the price ${main === undefined ? "" : formatMoney(main)}`} title="Change" onClick={() => act({ _tag: "change_price", price })}>
          <Icon icon={PencilEdit02Icon} />
        </Button>
        {only ? null : (
          <Button variant="ghost" size="icon-sm" aria-label={`Remove the price ${main === undefined ? "" : formatMoney(main)}`} title="Remove" onClick={() => act({ _tag: "remove_price", price })}>
            <Icon icon={Delete02Icon} />
          </Button>
        )}
      </div>
    </li>
  )
}

export interface ProductDetailProps {
  readonly product: ProductView
  readonly currency: CurrencyCode
  readonly close: () => void
}

export const ProductDetail = ({ product, currency, close }: ProductDetailProps) => {
  const [doing, setDoing] = useState<Doing>()
  // A closing sheet keeps drawing the price it was opened for.
  const [price, setPrice] = useState<Price>()
  const act = (next: Doing) => {
    setPrice("price" in next ? next.price : undefined)
    setDoing(next)
  }
  const done = () => setDoing(undefined)
  const sell = useWrite((zepay, active: boolean) => (active ? zepay.products.update(product.id, { active }) : zepay.products.remove(product.id)), ["products"])
  const removePrice = useWrite((zepay, gone: Price) => zepay.prices.remove(gone.id), ["products"])
  const link = linkOf(product.id)
  const { payments, volume } = product.sales
  return (
    <article aria-label={product.name} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <Status label={product.active ? "On sale" : "Not on sale"} tone={product.active ? "good" : "quiet"} />
          <div className="flex gap-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Edit product" title="Edit" onClick={() => act({ _tag: "edit" })}>
              <Icon icon={PencilEdit02Icon} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
              <Icon icon={Cancel01Icon} />
            </Button>
          </div>
        </div>
        {product.imageUrl === undefined ? null : (
          <img src={pictureAddress(product.imageUrl)} alt="" className="mb-5 aspect-[16/10] w-full rounded-2xl border object-cover" />
        )}
        <h2 className="font-display text-[26px] leading-tight font-medium tracking-[-0.025em] text-balance break-words">{product.name}</h2>
        {product.description === undefined ? null : <p className="mt-2 text-pretty break-words whitespace-pre-line text-muted-foreground">{product.description}</p>}

        <p className="mt-6 text-[13px] font-medium">{payments === 0 ? "No sales yet" : payments === 1 ? "Paid once" : `Paid ${count(payments, "time")}`}</p>
        {volume.map((money) => (
          <Amount key={money.currency} money={money} size="md" className="mt-1 flex" />
        ))}

        <div className="mt-7 flex h-7 items-center justify-between">
          <h3 className="text-[13px] font-medium">{product.prices.length === 1 ? "Price" : "Prices"}</h3>
          <Button variant="ghost" size="icon-sm" aria-label="Add a price" title="Add a price" onClick={() => act({ _tag: "add_price" })}>
            <Icon icon={Add01Icon} />
          </Button>
        </div>
        {product.prices.length === 0 ? (
          <p className="border-t py-3 text-[13px] text-pretty text-muted-foreground">Nobody can buy it until it has a price.</p>
        ) : (
          <ul className="mt-2">
            {product.prices.map((entry) => (
              <PriceRow key={entry.id} price={entry} only={product.prices.length === 1} act={act} />
            ))}
          </ul>
        )}
        {product.active ? (
          <button type="button" className="mt-6 rounded text-[13px] text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => act({ _tag: "stop" })}>
            Stop selling it
          </button>
        ) : null}
      </div>
      <footer className="space-y-3 border-t p-4">
        {sell.error === null || doing !== undefined ? null : <Failure failure={sell.error} />}
        <div className="flex gap-2">
          {product.active ? (
            <>
              <CopyButton text={link} className="flex-1">
                Copy link
              </CopyButton>
              <a href={link} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline" }), "flex-1")}>
                Open page
                <Icon icon={ArrowUpRight01Icon} />
              </a>
            </>
          ) : (
            <Button className="flex-1" disabled={sell.isPending} onClick={() => sell.mutate(true, { onSuccess: () => toast.success(`${product.name} is on sale again`) })}>
              {sell.isPending ? <Spinner /> : null}
              Sell it again
            </Button>
          )}
        </div>
      </footer>

      <FormSheet open={doing?._tag === "edit"} close={done}>
        <EditProduct product={product} close={done} />
      </FormSheet>
      <FormSheet open={doing?._tag === "add_price" || doing?._tag === "change_price"} close={done}>
        <PriceForm product={product} price={price} currency={product.prices[0]?.mainCurrency ?? currency} close={done} />
      </FormSheet>
      <Confirm
        open={doing?._tag === "stop"}
        close={() => {
          done()
          sell.reset()
        }}
        title={`Stop selling ${product.name}?`}
        text="Its link stops taking payments. People already subscribed keep paying, and you can sell it again later."
        yes="Stop selling"
        no="Keep selling"
        danger
        busy={sell.isPending}
        failure={sell.error}
        confirm={() =>
          sell.mutate(false, {
            onSuccess: () => {
              done()
              toast.success(`${product.name} is no longer on sale`)
            }
          })
        }
      />
      <Confirm
        open={doing?._tag === "remove_price"}
        close={() => {
          done()
          removePrice.reset()
        }}
        title="Remove this price?"
        text="New shoppers no longer see it. People already subscribed at this price keep it."
        yes="Remove"
        no="Keep it"
        danger
        busy={removePrice.isPending}
        failure={removePrice.error}
        confirm={() => {
          if (price !== undefined) {
            removePrice.mutate(price, {
              onSuccess: () => {
                done()
                toast.success("Price removed")
              }
            })
          }
        }}
      />
    </article>
  )
}
