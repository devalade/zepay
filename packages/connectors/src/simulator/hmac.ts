import { Option } from "effect"

const blockSize = 64
const digestSize = 32

const constants = new Uint32Array([
  0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b, 0x59_f1_11_f1, 0x92_3f_82_a4, 0xab_1c_5e_d5, 0xd8_07_aa_98,
  0x12_83_5b_01, 0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe, 0x9b_dc_06_a7, 0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86,
  0x0f_c1_9d_c6, 0x24_0c_a1_cc, 0x2d_e9_2c_6f, 0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52, 0xa8_31_c6_6d, 0xb0_03_27_c8,
  0xbf_59_7f_c7, 0xc6_e0_0b_f3, 0xd5_a7_91_47, 0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc, 0x53_38_0d_13,
  0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85, 0xa2_bf_e8_a1, 0xa8_1a_66_4b, 0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19,
  0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16, 0x1e_37_6c_08, 0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a,
  0x5b_9c_ca_4f, 0x68_2e_6f_f3, 0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08, 0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7,
  0xc6_71_78_f2
])

const rotateRight = (value: number, shift: number): number => ((value >>> shift) | (value << (32 - shift))) >>> 0

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

export const sha256 = (message: Uint8Array): Uint8Array<ArrayBuffer> => {
  const paddedLength = Math.ceil((message.length + 9) / blockSize) * blockSize
  const buffer = new Uint8Array(new ArrayBuffer(paddedLength))
  buffer.set(message)
  buffer[message.length] = 0x80
  const bits = message.length * 8
  const view = new DataView(buffer.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bits / 0x1_00_00_00_00))
  view.setUint32(paddedLength - 4, bits >>> 0)

  let h0 = 0x6a_09_e6_67
  let h1 = 0xbb_67_ae_85
  let h2 = 0x3c_6e_f3_72
  let h3 = 0xa5_4f_f5_3a
  let h4 = 0x51_0e_52_7f
  let h5 = 0x9b_05_68_8c
  let h6 = 0x1f_83_d9_ab
  let h7 = 0x5b_e0_cd_19
  const schedule = new Uint32Array(64)

  for (let offset = 0; offset < paddedLength; offset += blockSize) {
    for (let index = 0; index < 16; index += 1) {
      schedule[index] = view.getUint32(offset + index * 4)
    }
    for (let index = 16; index < 64; index += 1) {
      const w15 = schedule[index - 15] ?? 0
      const w2 = schedule[index - 2] ?? 0
      const s0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3)
      const s1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10)
      schedule[index] = ((schedule[index - 16] ?? 0) + s0 + (schedule[index - 7] ?? 0) + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let index = 0; index < 64; index += 1) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)
      const choice = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + choice + (constants[index] ?? 0) + (schedule[index] ?? 0)) >>> 0
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + majority) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  const digest = new Uint8Array(new ArrayBuffer(digestSize))
  const digestView = new DataView(digest.buffer)
  digestView.setUint32(0, h0)
  digestView.setUint32(4, h1)
  digestView.setUint32(8, h2)
  digestView.setUint32(12, h3)
  digestView.setUint32(16, h4)
  digestView.setUint32(20, h5)
  digestView.setUint32(24, h6)
  digestView.setUint32(28, h7)
  return digest
}

export const hmacSha256 = (secret: string, body: string): Uint8Array<ArrayBuffer> => {
  const secretBytes = utf8(secret)
  const key = new Uint8Array(new ArrayBuffer(blockSize))
  key.set(secretBytes.length > blockSize ? sha256(secretBytes) : secretBytes)
  const bodyBytes = utf8(body)

  const inner = new Uint8Array(new ArrayBuffer(blockSize + bodyBytes.length))
  const outer = new Uint8Array(new ArrayBuffer(blockSize + digestSize))
  for (let index = 0; index < blockSize; index += 1) {
    inner[index] = (key[index] ?? 0) ^ 0x36
    outer[index] = (key[index] ?? 0) ^ 0x5c
  }
  inner.set(bodyBytes, blockSize)
  outer.set(sha256(inner), blockSize)
  return sha256(outer)
}

const hexDigits = "0123456789abcdef"

export const toHex = (bytes: Uint8Array): string => {
  let hex = ""
  for (const byte of bytes) {
    hex += hexDigits.charAt(byte >>> 4) + hexDigits.charAt(byte & 0x0f)
  }
  return hex
}

const hexadecimal = /^[0-9a-fA-F]*$/

export const fromHex = (hex: string): Option.Option<Uint8Array> => {
  if (hex.length % 2 !== 0 || !hexadecimal.test(hex)) {
    return Option.none()
  }
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2))
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return Option.some(bytes)
}

export const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false
  }
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}
