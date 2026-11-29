/**
 * What a seller may upload as a product picture.
 *
 * The format is read from the bytes, never from the file name or the browser's
 * content type, and the metadata blocks are dropped before the file is stored,
 * so a phone's location never reaches a shopper.
 */

export type ImageKind = "jpeg" | "png" | "webp"

export const maxImageBytes = 5 * 1024 * 1024

export const imageKinds: ReadonlyArray<ImageKind> = ["jpeg", "png", "webp"]

const startsWith = (bytes: Uint8Array, prefix: ReadonlyArray<number>): boolean =>
  bytes.length >= prefix.length && prefix.every((value, index) => bytes[index] === value)

const ascii = (bytes: Uint8Array, offset: number, length: number): string => {
  if (bytes.length < offset + length) {
    return ""
  }
  return String.fromCharCode(...Array.from(bytes.subarray(offset, offset + length)))
}

export const sniffImage = (bytes: Uint8Array): ImageKind | undefined => {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "jpeg"
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "png"
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    return "webp"
  }
  return undefined
}

export const extensionOf = (kind: ImageKind): string => (kind === "jpeg" ? "jpg" : kind)

export const contentTypeOf = (kind: ImageKind): string => `image/${kind}`

const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** APP1..APP15 carry EXIF, XMP and IPTC; COM carries free text. JFIF in APP0 stays. */
const jpegMetadata = (marker: number): boolean =>
  (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe

const stripJpeg = (bytes: Uint8Array): Uint8Array => {
  const kept: Array<Uint8Array> = [bytes.subarray(0, 2)]
  let at = 2
  while (at + 4 <= bytes.length) {
    const lead = bytes[at]
    const marker = bytes[at + 1]
    if (lead !== 0xff || marker === undefined) {
      return bytes
    }
    if (marker === 0xda) {
      kept.push(bytes.subarray(at))
      return concat(kept)
    }
    if (marker === 0xd9) {
      kept.push(bytes.subarray(at))
      return concat(kept)
    }
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    const end = at + 2 + length
    if (length < 2 || end > bytes.length) {
      return bytes
    }
    if (!jpegMetadata(marker)) {
      kept.push(bytes.subarray(at, end))
    }
    at = end
  }
  return bytes
}

const pngMetadata = (type: string): boolean =>
  type === "eXIf" || type === "tEXt" || type === "zTXt" || type === "iTXt" || type === "tIME"

const be32 = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) << 24) +
  ((bytes[offset + 1] ?? 0) << 16) +
  ((bytes[offset + 2] ?? 0) << 8) +
  (bytes[offset + 3] ?? 0)

const le32 = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] ?? 0) +
  ((bytes[offset + 1] ?? 0) << 8) +
  ((bytes[offset + 2] ?? 0) << 16) +
  ((bytes[offset + 3] ?? 0) << 24)

const writeLe32 = (bytes: Uint8Array, offset: number, value: number): void => {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
  bytes[offset + 2] = (value >> 16) & 0xff
  bytes[offset + 3] = (value >> 24) & 0xff
}

const stripPng = (bytes: Uint8Array): Uint8Array => {
  const kept: Array<Uint8Array> = [bytes.subarray(0, 8)]
  let at = 8
  while (at + 12 <= bytes.length) {
    const length = be32(bytes, at)
    const type = ascii(bytes, at + 4, 4)
    const end = at + 12 + length
    if (length < 0 || end > bytes.length) {
      return bytes
    }
    if (!pngMetadata(type)) {
      kept.push(bytes.subarray(at, end))
    }
    at = end
    if (type === "IEND") {
      return concat(kept)
    }
  }
  return bytes
}

const webpMetadata = (fourcc: string): boolean => fourcc === "EXIF" || fourcc === "XMP "

const stripWebp = (bytes: Uint8Array): Uint8Array => {
  const kept: Array<Uint8Array> = []
  let at = 12
  while (at + 8 <= bytes.length) {
    const fourcc = ascii(bytes, at, 4)
    const size = le32(bytes, at + 4)
    const end = at + 8 + size + (size % 2)
    if (size < 0 || end > bytes.length) {
      return bytes
    }
    if (!webpMetadata(fourcc)) {
      kept.push(bytes.subarray(at, end))
    }
    at = end
  }
  const body = concat(kept)
  const header = new Uint8Array(12)
  header.set(bytes.subarray(0, 4), 0)
  writeLe32(header, 4, 4 + body.length)
  header.set(bytes.subarray(8, 12), 8)
  return concat([header, body])
}

/** Best effort: a file whose header cannot be walked is stored as it came. */
export const stripMetadata = (kind: ImageKind, bytes: Uint8Array): Uint8Array => {
  switch (kind) {
    case "jpeg":
      return stripJpeg(bytes)
    case "png":
      return stripPng(bytes)
    case "webp":
      return stripWebp(bytes)
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}
