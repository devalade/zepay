import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { Product } from "@zepay/domain"
import { PublicQuote } from "@zepay/api-spec"
import {
  apiKey,
  expectErrorCode,
  get,
  merchantId,
  otherMerchantId,
  post,
  put,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const ProductImagesBody = Schema.Struct({ data: Schema.Array(Schema.String) })
const UploadBody = Schema.Struct({ url: Schema.String })
const decodeImages = Schema.decodeUnknownSync(ProductImagesBody)
const decodeUpload = Schema.decodeUnknownSync(UploadBody)
const decodeProduct = Schema.decodeUnknownSync(Product)
const decodeQuote = Schema.decodeUnknownSync(PublicQuote)

const bytesOf = (values: ReadonlyArray<number>): Uint8Array => Uint8Array.from(values)

const chunk = (type: string, data: ReadonlyArray<number>): ReadonlyArray<number> => {
  const length = data.length
  return [
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
    ...Array.from(type, (letter) => letter.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0
  ]
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const png = (): Uint8Array =>
  bytesOf([
    ...pngSignature,
    ...chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
    ...chunk("eXIf", [0x4d, 0x4d, 0x00, 0x2a]),
    ...chunk("IDAT", [1, 2, 3, 4]),
    ...chunk("IEND", [])
  ])

const jpegStart = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]

const createProduct = async (name: string): Promise<string> => {
  const response = await post("/v1/products", { name })
  expect(response.status).toBe(201)
  return decodeProduct(await response.json()).id
}

const upload = (productId: string, body: Uint8Array, name = "photo.png", type = "image/png") => {
  const form = new FormData()
  form.set("file", new File([body], name, { type }))
  return SELF.fetch(`https://api.zepay.test/v1/products/${productId}/images`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}` },
    body: form
  })
}

const contains = (bytes: Uint8Array, text: string): boolean => {
  const needle = Array.from(text, (letter) => letter.charCodeAt(0))
  for (let at = 0; at + needle.length <= bytes.length; at += 1) {
    if (needle.every((value, offset) => bytes[at + offset] === value)) {
      return true
    }
  }
  return false
}

beforeEach(async () => {
  await resetData()
  await seed()
  await seedMerchant(otherMerchantId, "sk_test_other_merchant_key_000000000000000000")
})

describe("product pictures", () => {
  it("stores a picture, serves it and keeps the first one as the cover", async () => {
    const productId = await createProduct("Ledger")
    const response = await upload(productId, png())
    expect(response.status).toBe(201)
    const { url } = decodeUpload(await response.json())
    expect(url.startsWith(`/media/${merchantId}/${productId}/`)).toBe(true)
    expect(url.endsWith(".png")).toBe(true)

    const listed = decodeImages(await (await get(`/v1/products/${productId}/images`)).json())
    expect(listed.data).toEqual([url])

    const product = decodeProduct(await (await get(`/v1/products/${productId}`)).json())
    expect(product.imageUrl).toBe(url)

    const served = await SELF.fetch(`https://api.zepay.test${url}`)
    expect(served.status).toBe(200)
    expect(served.headers.get("content-type")).toBe("image/png")
    expect(served.headers.get("cache-control")).toContain("max-age=31536000")
    expect(served.headers.get("x-content-type-options")).toBe("nosniff")
  })

  it("reads the format from the bytes and refuses anything else", async () => {
    const productId = await createProduct("Ledger")
    const gif = bytesOf([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00])
    await expectErrorCode(await upload(productId, gif, "photo.png", "image/png"), 415, "image_type_not_allowed")

    const empty = await upload(productId, bytesOf([]), "photo.png")
    await expectErrorCode(empty, 422, "validation_failed")
  })

  it("refuses a picture over the size limit", async () => {
    const productId = await createProduct("Ledger")
    const big = new Uint8Array(5 * 1024 * 1024 + 1)
    big.set(jpegStart)
    await expectErrorCode(await upload(productId, big, "photo.jpg", "image/jpeg"), 413, "image_too_large")
  })

  it("keeps at most four pictures", async () => {
    const productId = await createProduct("Ledger")
    for (let index = 0; index < 4; index += 1) {
      expect((await upload(productId, png())).status).toBe(201)
    }
    await expectErrorCode(await upload(productId, png()), 422, "validation_failed")
  })

  it("strips the metadata block before the file is stored", async () => {
    const productId = await createProduct("Ledger")
    const { url } = decodeUpload(await (await upload(productId, png())).json())
    const key = url.replace("/media/", "")
    const object = await env.MEDIA.get(key)
    expect(object).not.toBeNull()
    const stored = new Uint8Array(await (object?.arrayBuffer() ?? new ArrayBuffer(0)))
    expect(contains(stored, "eXIf")).toBe(false)
    expect(contains(stored, "IHDR")).toBe(true)
  })

  it("reorders and removes the gallery as one list", async () => {
    const productId = await createProduct("Ledger")
    const first = decodeUpload(await (await upload(productId, png())).json()).url
    const second = decodeUpload(await (await upload(productId, png())).json()).url

    const replaced = decodeImages(
      await (await put(`/v1/products/${productId}/images`, { urls: [second, first] })).json()
    )
    expect(replaced.data).toEqual([second, first])
    const product = decodeProduct(await (await get(`/v1/products/${productId}`)).json())
    expect(product.imageUrl).toBe(second)

    const removed = decodeImages(
      await (await put(`/v1/products/${productId}/images`, { urls: [first] })).json()
    )
    expect(removed.data).toEqual([first])
  })

  it("brings every picture to the public quote in the seller's order", async () => {
    const productId = await createProduct("Ledger")
    await post(`/v1/products/${productId}/prices`, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })
    const first = decodeUpload(await (await upload(productId, png())).json()).url
    const second = decodeUpload(await (await upload(productId, png(), "shop.png")).json()).url
    const third = decodeUpload(await (await upload(productId, png(), "shelf.png")).json()).url

    const quoted = decodeQuote(
      await (await SELF.fetch(`https://api.zepay.test/v1/public/products/${productId}/quote?currency=NGN`)).json()
    )
    expect(quoted.product.images).toHaveLength(3)
    expect(quoted.product.images).toEqual([first, second, third])
    expect(quoted.product.imageUrl).toBe(first)
  })

  it("accepts an https picture link and refuses a plain http one", async () => {
    const productId = await createProduct("Ledger")
    const linked = decodeImages(
      await (
        await put(`/v1/products/${productId}/images`, {
          urls: ["https://cdn.example.test/ledger.png"]
        })
      ).json()
    )
    expect(linked.data).toEqual(["https://cdn.example.test/ledger.png"])

    await expectErrorCode(
      await put(`/v1/products/${productId}/images`, {
        urls: ["http://cdn.example.test/ledger.png"]
      }),
      422,
      "validation_failed"
    )
  })

  it("refuses a picture link the product does not own", async () => {
    const productId = await createProduct("Ledger")
    await expectErrorCode(
      await put(`/v1/products/${productId}/images`, { urls: ["/media/someone-else/photo.png"] }),
      422,
      "validation_failed"
    )
  })

  it("refuses another merchant's product and an unknown picture", async () => {
    const productId = await createProduct("Ledger")
    await expectErrorCode(
      await get(`/v1/products/${productId}/images`, "sk_test_other_merchant_key_000000000000000000"),
      404,
      "product_not_found"
    )
    const missing = await SELF.fetch("https://api.zepay.test/media/nobody/photo.png")
    expect(missing.status).toBe(404)
    expect(missing.headers.get("x-content-type-options")).toBe("nosniff")
  })
})
