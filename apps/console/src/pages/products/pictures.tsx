import { Cancel01Icon, ImageAdd02Icon, StarIcon } from "@hugeicons/core-free-icons"
import type { ProductId } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import type { ZepayClient } from "@zepay/sdk"
import { cn } from "cn"
import { Effect } from "effect"
import { useEffect, useRef, useState } from "react"
import { place } from "#app/place.ts"
import { Field } from "#parts/field.tsx"

export const pictureLimit = 4
const maxBytes = 5 * 1024 * 1024
const kinds = ["image/jpeg", "image/png", "image/webp"]

/** A picture already on the product, or a file waiting to be sent. */
export type Picture = { readonly url: string } | { readonly url: string; readonly file: File }

export const pictureAddress = (url: string): string => (url.startsWith("/") ? `${place.baseUrl}${url}` : url)

const problemOf = (files: ReadonlyArray<File>, room: number): string | undefined => {
  if (files.some((file) => !kinds.includes(file.type))) {
    return "Use JPEG, PNG or WebP pictures."
  }
  if (files.some((file) => file.size > maxBytes)) {
    return "Each picture must be under 5 MB."
  }
  return files.length > room ? `A product shows up to ${pictureLimit} pictures.` : undefined
}

/** Sends the new pictures and leaves the product with exactly these, in this order. */
export const savePictures = (zepay: ZepayClient, id: ProductId, before: ReadonlyArray<string>, pictures: ReadonlyArray<Picture>) =>
  Effect.gen(function* () {
    const kept = pictures.flatMap((picture) => ("file" in picture ? [] : [picture.url]))
    if (before.some((url) => !kept.includes(url))) {
      yield* zepay.products.replaceImages(id, { urls: kept })
    }
    const urls: Array<string> = []
    for (const picture of pictures) {
      urls.push("file" in picture ? (yield* zepay.media.uploadProductImage(id, picture.file)).url : picture.url)
    }
    if (urls.some((url, index) => url !== before[index])) {
      yield* zepay.products.replaceImages(id, { urls })
    }
  })

export interface PicturesProps {
  readonly pictures: ReadonlyArray<Picture>
  readonly change: (pictures: ReadonlyArray<Picture>) => void
}

/** Up to four pictures. The first is the cover shoppers see. */
export const Pictures = ({ pictures, change }: PicturesProps) => {
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string>()
  const [over, setOver] = useState(false)
  const previews = useRef(new Set<string>())
  useEffect(() => {
    const made = previews.current
    return () => {
      for (const url of made) {
        URL.revokeObjectURL(url)
      }
    }
  }, [])
  const room = pictureLimit - pictures.length
  const add = (files: ReadonlyArray<File>) => {
    const wrong = problemOf(files, room)
    setProblem(wrong)
    if (wrong === undefined) {
      change([
        ...pictures,
        ...files.map((file) => {
          const url = URL.createObjectURL(file)
          previews.current.add(url)
          return { url, file }
        })
      ])
    }
  }
  return (
    <Field id="pictures" label="Pictures" optional problem={problem}>
      <div
        className={cn("grid grid-cols-4 gap-2 rounded-xl", over && "ring-3 ring-ring/50")}
        onDragOver={(event) => {
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setOver(false)
          add([...event.dataTransfer.files])
        }}
      >
        {pictures.map((picture, index) => (
          <div key={picture.url} className="group relative aspect-square overflow-hidden rounded-xl border bg-muted">
            <img src={"file" in picture ? picture.url : pictureAddress(picture.url)} alt={index === 0 ? "Cover" : `Picture ${index + 1}`} className="size-full object-cover" />
            <div className="absolute inset-x-1 top-1 flex justify-between">
              {index === 0 ? (
                <span className="rounded-md bg-background px-1.5 py-0.5 text-[11px] font-medium">Cover</span>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-xs"
                  aria-label={`Make picture ${index + 1} the cover`}
                  title="Make this the cover"
                  onClick={() => change([picture, ...pictures.filter((entry) => entry !== picture)])}
                >
                  <Icon icon={StarIcon} />
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                aria-label={`Remove picture ${index + 1}`}
                onClick={() => {
                  setProblem(undefined)
                  change(pictures.filter((entry) => entry !== picture))
                }}
              >
                <Icon icon={Cancel01Icon} />
              </Button>
            </div>
          </div>
        ))}
        {room > 0 ? (
          <button
            type="button"
            id="pictures"
            onClick={() => input.current?.click()}
            className="grid aspect-square place-items-center rounded-xl border border-dashed border-input text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Icon icon={ImageAdd02Icon} className="size-5" />
            <span className="sr-only">Add a picture</span>
          </button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept={kinds.join(",")}
        aria-label="Choose pictures"
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          add([...(event.target.files ?? [])])
          event.target.value = ""
        }}
      />
    </Field>
  )
}
