import { Add01Icon, PackageIcon } from "@hugeicons/core-free-icons"
import { Link, useMatchRoute, useNavigate, useParams } from "@tanstack/react-router"
import type { ProductView } from "@zepay/api-spec"
import { ProductId } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { buttonVariants } from "@zepay/kit/ui/button"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { usePages, useSession } from "#data/client.ts"
import { count } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { LoadingRows, More } from "#parts/loading.tsx"
import { NewProduct } from "./ProductForms.tsx"
import { ProductDetail } from "./ProductDetail.tsx"
import { pictureAddress } from "./pictures.tsx"
import { bestSellerOf, firstCurrencyOf, howOften, mainAmountOf } from "./product.ts"

const productIdOf = known(ProductId)

const Cover = ({ url }: { readonly url: string | undefined }) => (
  <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border bg-muted text-faint">
    {url === undefined ? <Icon icon={PackageIcon} className="size-[18px]" /> : <img src={pictureAddress(url)} alt="" loading="lazy" className="size-full object-cover" />}
  </span>
)

const PriceNote = ({ prices: [first, ...more] }: Pick<ProductView, "prices">) =>
  first === undefined ? null : (
    <span className="block text-[12px] text-small">
      {howOften(first)}
      {more.length === 0 ? null : <span className="max-md:sr-only">, and {count(more.length, "other price")}</span>}
    </span>
  )

const Row = ({ product, open }: { readonly product: ProductView; readonly open: boolean }) => {
  const [first] = product.prices
  const price = first === undefined ? undefined : mainAmountOf(first)
  const [money, ...more] = product.sales.volume
  return (
    <Link
      to="/products/$id"
      params={{ id: product.id }}
      replace={open}
      data-id={product.id}
      className="grid min-h-[72px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:grid-cols-[40px_minmax(0,1fr)_minmax(110px,auto)_minmax(110px,auto)] md:gap-x-6 md:px-8"
    >
      <Cover url={product.imageUrl} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{product.name}</span>
        <span className="block truncate text-[13px] text-muted-foreground">
          {[product.active ? undefined : "Not on sale", product.description].filter((part) => part !== undefined).join(". ")}
        </span>
      </span>
      <span className="text-right">
        {price === undefined ? <span className="text-[13px] text-muted-foreground">No price</span> : <Amount money={price} />}
        <PriceNote prices={product.prices} />
      </span>
      <span className="hidden text-right md:block">
        {money === undefined ? <span className="text-[13px] text-muted-foreground">No sales yet</span> : <Amount money={money} />}
        {money === undefined ? null : (
          <span className="block text-[12px] text-small">
            {`${product.sales.payments.toLocaleString("en-US")} sold${more.length === 0 ? "" : `, ${count(more.length + 1, "currency", "currencies")}`}`}
          </span>
        )}
      </span>
    </Link>
  )
}

const sellingNote = (products: ReadonlyArray<ProductView>): string => {
  const best = bestSellerOf(products)
  if (best !== undefined) {
    return `${best.name} sells the most.`
  }
  const sold = products.reduce((sum, product) => sum + product.sales.payments, 0)
  return sold > 0 ? `${count(sold, "sale")} so far.` : products.some((product) => product.active) ? "Share a link to make the first sale." : "Create a product, get a link, get paid."
}

export const Products = () => {
  const { merchant } = useSession()
  const navigate = useNavigate()
  const params = useParams({ strict: false })
  const making = useMatchRoute()({ to: "/products/new" }) !== false
  const openId = making ? undefined : productIdOf(params.id)
  const pages = usePages(["products", "list"], (zepay, cursor) => zepay.products.list({ limit: 100, ...cursor }))
  const products = useMemo(
    // What is on sale comes first, the newest at the top.
    () => (pages.data?.pages.flatMap((page) => page.data) ?? []).toSorted((left, right) => Number(right.active) - Number(left.active) || (left.id < right.id ? 1 : -1)),
    [pages.data]
  )
  const ids = useMemo(() => products.map((product) => product.id), [products])
  const go = useCallback(
    (id: ProductId | undefined) => {
      void navigate(id === undefined ? { to: "/products" } : { to: "/products/$id", params: { id }, replace: openId !== undefined })
    },
    [navigate, openId]
  )
  const { fetchNextPage } = pages
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const selling = products.filter((product) => product.active)
  const currency = firstCurrencyOf(products, merchant.country)
  const loaded = pages.data !== undefined
  return (
    <>
      <Beside
        label="Product"
        openId={openId}
        ids={ids}
        go={go}
        detail={(id, close) => {
          const product = products.find((entry) => entry.id === id)
          return product === undefined ? (
            <div className="p-6">{loaded ? <Empty>This product is not here anymore.</Empty> : <LoadingRows />}</div>
          ) : (
            <ProductDetail key={id} product={product} currency={currency} close={close} />
          )
        }}
      >
        <Headline
          lead={loaded ? (selling.length === 0 ? "Nothing on sale yet." : `${count(selling.length, "product")} on sale.`) : "\u00a0"}
          rest={loaded ? sellingNote(products) : "\u00a0"}
        >
          <Link to="/products/new" className={buttonVariants()}>
            <Icon icon={Add01Icon} />
            New product
          </Link>
        </Headline>
        {loaded ? (
          <ul>
            {products.map((product) => (
              <li key={product.id}>
                <Row product={product} open={openId !== undefined} />
              </li>
            ))}
          </ul>
        ) : pages.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={pages.error} again={() => void pages.refetch()} className="mx-5 md:mx-8" />
        )}
        <More hasMore={pages.hasNextPage} loading={pages.isFetchingNextPage} load={loadMore} />
      </Beside>
      <FormSheet open={making} close={() => go(undefined)}>
        <NewProduct currency={currency} close={() => go(undefined)} />
      </FormSheet>
    </>
  )
}
