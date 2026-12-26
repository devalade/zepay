import type { ProductView } from "@zepay/api-spec"
import type { CurrencyCode, Price, Product } from "@zepay/domain"
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Input } from "@zepay/kit/ui/input"
import { SheetFooter } from "@zepay/kit/ui/sheet"
import { toast } from "@zepay/kit/ui/sonner"
import { Textarea } from "@zepay/kit/ui/textarea"
import { Effect } from "effect"
import { useRef, useState } from "react"
import { useRead, useWrite } from "#data/client.ts"
import { CopyButton } from "#parts/copy.tsx"
import { Field } from "#parts/field.tsx"
import { SheetForm, SheetTop } from "#parts/form-sheet.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { Failure } from "#parts/failure.tsx"
import { Pictures, savePictures } from "./pictures.tsx"
import type { Picture } from "./pictures.tsx"
import { emptyPrice, everyRequestOf, draftOf, moneysOf, PriceFields } from "./PriceFields.tsx"
import type { PriceDraft } from "./PriceFields.tsx"
import { linkOf } from "./product.ts"

interface About {
  readonly name: string
  readonly description: string
}

interface AboutFieldsProps {
  readonly about: About
  readonly change: (about: About) => void
  readonly checked: boolean
}

const AboutFields = ({ about, change, checked }: AboutFieldsProps) => {
  const nameless = checked && about.name.trim() === ""
  return (
    <>
      <Field id="name" label="Name" problem={nameless ? "Give the product a name." : undefined}>
        <Input
          id="name"
          autoFocus
          autoComplete="off"
          value={about.name}
          aria-invalid={nameless}
          onChange={(event) => change({ ...about, name: event.target.value })}
        />
      </Field>
      <Field id="description" label="What the shopper gets" optional>
        <Textarea
          id="description"
          rows={3}
          value={about.description}
          onChange={(event) => change({ ...about, description: event.target.value })}
        />
      </Field>
    </>
  )
}

/** The link is the reason the product exists, so it is the last thing the form says. */
const OnSale = ({ product, close }: { readonly product: Product; readonly close: () => void }) => (
  <>
    <SheetTop title={`${product.name} is on sale`} text="Send this link to a shopper. They can pay right away." />
    <div className="flex-1 px-6 py-4">
      <a
        href={linkOf(product.id)}
        target="_blank"
        rel="noreferrer"
        className="block rounded-xl bg-accent px-4 py-5 text-[15px] font-medium break-all text-accent-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {linkOf(product.id).replace(/^https?:\/\//u, "")}
        <Icon icon={ArrowUpRight01Icon} className="ml-1 inline align-[-3px]" />
      </a>
    </div>
    <SheetFooter className="flex-row border-t p-4">
      <CopyButton text={linkOf(product.id)} className="flex-1">
        Copy link
      </CopyButton>
      <Button variant="outline" className="flex-1" onClick={close}>
        Done
      </Button>
    </SheetFooter>
  </>
)

export const NewProduct = ({ currency, close }: { readonly currency: CurrencyCode; readonly close: () => void }) => {
  const [about, setAbout] = useState<About>({ name: "", description: "" })
  const [price, setPrice] = useState<PriceDraft>(() => emptyPrice(currency))
  const [pictures, setPictures] = useState<ReadonlyArray<Picture>>([])
  const [checked, setChecked] = useState(false)
  const [made, setMade] = useState<Product>()
  // Saving takes several steps. A retry goes on from the last one that worked,
  // so it never leaves two products or two prices.
  const saved = useRef<{ product?: Product; priced?: true }>({})
  const create = useWrite(
    (zepay, request: { readonly name: string; readonly moneys: NonNullable<ReturnType<typeof moneysOf>> }) =>
      Effect.gen(function* () {
        const description = about.description.trim()
        const fields = { name: request.name, ...(description === "" ? undefined : { description }) }
        const product =
          saved.current.product === undefined
            ? yield* zepay.products.create(fields)
            : yield* zepay.products.update(saved.current.product.id, { name: request.name, description: description === "" ? null : description })
        saved.current.product = product
        if (saved.current.priced === undefined) {
          yield* zepay.products.createPrice(product.id, {
            ...everyRequestOf(price.every),
            convertOtherCurrencies: price.convert,
            currencyPrices: request.moneys
          })
          saved.current.priced = true
        }
        const before = yield* zepay.products.listImages(product.id)
        yield* savePictures(zepay, product.id, before.data, pictures)
        return product
      }),
    ["products"]
  )
  if (made !== undefined) {
    return <OnSale product={made} close={close} />
  }
  const moneys = moneysOf(price)
  const name = about.name.trim()
  return (
    <SheetForm
      title="New product"
      text="You get a link to share as soon as it is created."
      save="Create product"
      busy={create.isPending}
      failure={create.error}
      changed={about.name !== "" || about.description !== "" || price.rows[0].amount !== undefined || pictures.length > 0}
      submit={() => {
        setChecked(true)
        if (name !== "" && moneys !== undefined) {
          create.mutate({ name, moneys }, { onSuccess: setMade })
        }
      }}
    >
      <AboutFields about={about} change={setAbout} checked={checked} />
      <PriceFields draft={price} change={setPrice} checked={checked} />
      <Pictures pictures={pictures} change={setPictures} />
    </SheetForm>
  )
}

export const EditProduct = ({ product, close }: { readonly product: ProductView; readonly close: () => void }) => {
  const images = useRead(["products", "images", product.id], (zepay) => zepay.products.listImages(product.id))
  if (images.data === undefined) {
    return (
      <>
        <SheetTop title={`Edit ${product.name}`} />
        {images.error === null ? <LoadingRows /> : <Failure failure={images.error} again={() => void images.refetch()} className="mx-6" />}
      </>
    )
  }
  return <EditForm product={product} images={images.data.data} close={close} />
}

interface EditFormProps {
  readonly product: ProductView
  readonly images: ReadonlyArray<string>
  readonly close: () => void
}

const EditForm = ({ product, images, close }: EditFormProps) => {
  const [before] = useState(images)
  const [about, setAbout] = useState<About>({ name: product.name, description: product.description ?? "" })
  const [pictures, setPictures] = useState<ReadonlyArray<Picture>>(() => before.map((url) => ({ url })))
  const [checked, setChecked] = useState(false)
  const name = about.name.trim()
  const description = about.description.trim()
  const save = useWrite(
    (zepay) =>
      Effect.gen(function* () {
        yield* zepay.products.update(product.id, { name, description: description === "" ? null : description })
        const current = yield* zepay.products.listImages(product.id)
        yield* savePictures(zepay, product.id, current.data, pictures)
      }),
    ["products"]
  )
  return (
    <SheetForm
      title={`Edit ${product.name}`}
      save="Save"
      busy={save.isPending}
      failure={save.error}
      changed={
        about.name !== product.name ||
        about.description !== (product.description ?? "") ||
        pictures.length !== before.length ||
        pictures.some((picture, index) => picture.url !== before[index])
      }
      submit={() => {
        setChecked(true)
        if (name !== "") {
          save.mutate(undefined, {
            onSuccess: () => {
              toast.success("Saved")
              close()
            }
          })
        }
      }}
    >
      <AboutFields about={about} change={setAbout} checked={checked} />
      <Pictures pictures={pictures} change={setPictures} />
    </SheetForm>
  )
}

export interface PriceFormProps {
  readonly product: ProductView
  /** The price to change, or nothing for a new one. */
  readonly price: Price | undefined
  readonly currency: CurrencyCode
  readonly close: () => void
}

export const PriceForm = ({ product, price, currency, close }: PriceFormProps) => {
  const [start] = useState(() => (price === undefined ? emptyPrice(currency) : draftOf(price)))
  const [draft, setDraft] = useState(start)
  const [checked, setChecked] = useState(false)
  const save = useWrite(
    (zepay, moneys: NonNullable<ReturnType<typeof moneysOf>>) =>
      price === undefined
        ? zepay.products.createPrice(product.id, {
            ...everyRequestOf(draft.every),
            convertOtherCurrencies: draft.convert,
            currencyPrices: moneys
          })
        : Effect.andThen(
            zepay.prices.update(price.id, { convertOtherCurrencies: draft.convert }),
            zepay.prices.replaceCurrencyPrices(price.id, { currencyPrices: moneys })
          ),
    ["products"]
  )
  return (
    <SheetForm
      title={price === undefined ? "Add a price" : "Change the price"}
      text={
        price === undefined
          ? `Shoppers choose between the prices of ${product.name}.`
          : price.type === "recurring"
            ? "New subscribers pay it. People already subscribed keep the price they signed up for."
            : "The next shopper pays it."
      }
      save={price === undefined ? "Add price" : "Save price"}
      busy={save.isPending}
      failure={save.error}
      changed={draft !== start}
      submit={() => {
        setChecked(true)
        const moneys = moneysOf(draft)
        if (moneys !== undefined) {
          save.mutate(moneys, {
            onSuccess: () => {
              toast.success(price === undefined ? "Price added" : "Price saved")
              close()
            }
          })
        }
      }}
    >
      <PriceFields draft={draft} change={setDraft} checked={checked} fixed={price !== undefined} autoFocus />
    </SheetForm>
  )
}
