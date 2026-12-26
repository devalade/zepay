import { PackageIcon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { place } from "#app/place.ts"

/** Where a product's picture is served from. */
export const pictureAddress = (url: string): string => (url.startsWith("/") ? `${place.baseUrl}${url}` : url)

/** A product's first picture, or a plain parcel. */
export const Cover = ({ url }: { readonly url: string | undefined }) => (
  <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border bg-muted text-faint">
    {url === undefined ? <Icon icon={PackageIcon} className="size-[18px]" /> : <img src={pictureAddress(url)} alt="" loading="lazy" className="size-full object-cover" />}
  </span>
)
