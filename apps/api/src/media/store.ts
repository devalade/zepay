import { Effect } from "effect"

export const mediaPath = "/media/"

export const mediaKeyOf = (
  merchantId: string,
  productId: string,
  name: string,
  extension: string
): string => `${merchantId}/${productId}/${name}.${extension}`

export const mediaUrlOf = (key: string): string => `${mediaPath}${key}`

/** Only a path this API minted can come back in a reorder. */
export const keyOfMediaUrl = (url: string): string | undefined =>
  url.startsWith(mediaPath) && url.length > mediaPath.length ? url.slice(mediaPath.length) : undefined

export const imageCacheControl = "public, max-age=31536000, immutable"

export const putImage = (
  bucket: R2Bucket,
  key: string,
  bytes: Uint8Array,
  contentType: string
): Effect.Effect<void> =>
  Effect.promise(async () => {
    await bucket.put(key, bytes, {
      httpMetadata: { contentType, cacheControl: imageCacheControl }
    })
  })

export const readImage = (
  bucket: R2Bucket,
  key: string
): Effect.Effect<R2ObjectBody | null> => Effect.promise(() => bucket.get(key))
