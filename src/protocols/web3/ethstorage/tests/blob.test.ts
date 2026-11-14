import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BLOB_BYTES, MAX_PIECE_BYTES, ROUNDS, encodeBlob } from '../blob.js'

/** Bytes that differ from each other and from their neighbours at every length, so a shifted byte is seen. */
const data = (length: number): Uint8Array => Uint8Array.from({ length }, (_, index) => (index * 167 + 13 + (index >> 8) * 7) & 255)
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** SHA-256 of the 131072-byte blob EthStorage's own SDK makes of `data(length)`. */
const SDK_BLOB_DIGESTS: Record<number, string> = {
  1: 'da16c33ed06eb3d4c1c6a47dc27c41667ca7ed01bca0680373b691fa6b40d498',
  27: '8deff2c2667507eeff9e32640582c59713a20a19461908374829bce5b6996f8b',
  28: 'c4d9b1c6067b86c352abbd0589cd24eedc2edb64ff9112a16ccb145de8f4d809',
  31: '117eb372c8b0472c7ccd1a8f08d9c3fc5a4ad5b3fc415c1be960eb2593369242',
  127: '65f5980b6122ffc5f197bab38a46e74d943331bac4d5f6af1a99562b6a51ae7d',
  128: '5a7add64eec45de1bc1aa407944c599f38a22573ad9673a00c17acdc950d6de5',
  4286: '9c8e2521daabbaf469acf184bcd7b90778875787f4d1892968c5fd09fbeed705',
  29033: 'fefc324321ae126984fca01002271d8eacaccb02706a7423c7e2b9b42b58298e',
  130043: '03d24cd4d663dd40e4665592001ef7b7453cfef79f8fb26383412d80178be407',
  130044: 'f1867818f1f62358141a700e98ff4f52d272eadafe111f91afb53a007fbeae21'
}

/** The inverse, from the encoding's definition and not from the encoder: each round's four elements give back 127 bytes. Throws on a blob the encoder could not have made. */
function decodeBlob (blob: Uint8Array): Uint8Array {
  const stream = new Uint8Array(ROUNDS * 127)
  for (let round = 0; round < ROUNDS; round++) {
    const [e0, e1, e2, e3] = [0, 1, 2, 3].map((n) => blob.subarray(round * 128 + n * 32, round * 128 + n * 32 + 32)) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array]
    for (const element of [e0, e1, e2, e3]) if (((element[0] ?? 0) & 0xc0) !== 0) throw new Error('an element is not below 2^254')
    const x = ((e1[0] ?? 0) & 0x30) << 2 | ((e0[0] ?? 0) & 0x3f)
    const y = ((e3[0] ?? 0) & 0x0f) << 4 | ((e1[0] ?? 0) & 0x0f)
    const z = ((e3[0] ?? 0) & 0x30) << 2 | ((e2[0] ?? 0) & 0x3f)
    stream.set([...e0.subarray(1), x, ...e1.subarray(1), y, ...e2.subarray(1), z, ...e3.subarray(1)], round * 127)
  }
  if (stream[0] !== 0) throw new Error('not version 0')
  const length = (stream[1] ?? 0) * 65536 + (stream[2] ?? 0) * 256 + (stream[3] ?? 0)
  if (!stream.subarray(4 + length).every((byte) => byte === 0)) throw new Error('bytes after the data')
  return stream.slice(4, 4 + length)
}

describe('the blob EthStorage packs a piece into', () => {
  it('holds 1024 rounds of 127 bytes less a 4-byte header', () => {
    expect(BLOB_BYTES).toBe(32 * 4096)
    expect(MAX_PIECE_BYTES).toBe(130_044)
    expect(MAX_PIECE_BYTES).toBe((4 * 31 + 3) * 1024 - 4)
  })

  it.each(Object.entries(SDK_BLOB_DIGESTS))('is the SDK\'s blob for %s bytes', (length, digest) => {
    const blob = encodeBlob(data(Number(length)))
    expect(blob).toHaveLength(BLOB_BYTES)
    expect(sha256(blob)).toBe(digest)
  })

  it('is all zeros for a piece of no bytes: version 0 and length 0 are zeros too', () => {
    const blob = encodeBlob(new Uint8Array(0))
    expect(blob).toHaveLength(BLOB_BYTES)
    expect(blob.every((byte) => byte === 0)).toBe(true)
    expect(decodeBlob(blob)).toHaveLength(0)
  })

  it('writes the header, then the bytes, into the first element of the first round', () => {
    expect([...encodeBlob(Uint8Array.of(0xaa, 0xbb, 0xcc)).subarray(0, 8)]).toEqual([0, 0, 0, 0, 3, 0xaa, 0xbb, 0xcc])
    expect([...encodeBlob(data(70_000)).subarray(1, 5)]).toEqual([0, 0x01, 0x11, 0x70])
  })

  it('gives every element a first byte below 0x40, so every element is a field element', () => {
    for (const length of [1, 500, 130_044]) {
      const blob = encodeBlob(data(length).map((byte) => byte | 0x80))
      for (let element = 0; element < 4096; element++) expect(blob[element * 32]).toBeLessThan(0x40)
    }
  })

  it('is undone by the inverse, for lengths around every boundary of a round and a field element', () => {
    const lengths = [...Array.from({ length: 70 }, (_, index) => index), 126, 127, 128, 129, 253, 254, 255, 256, 257, 1000, 4286, 65_535, 65_536, 65_537, 130_043, 130_044]
    for (const length of lengths) expect(decodeBlob(encodeBlob(data(length)))).toEqual(data(length))
  }, 30_000)

  it('refuses a piece that does not fit, and a value that is not bytes, and leaves the piece as it was', () => {
    expect(() => encodeBlob(new Uint8Array(MAX_PIECE_BYTES + 1))).toThrow(RangeError)
    expect(() => encodeBlob('text' as never)).toThrow(TypeError)
    expect(() => encodeBlob(new Uint8Array(MAX_PIECE_BYTES))).not.toThrow()
    const piece = data(300)
    const copy = piece.slice()
    encodeBlob(piece)
    expect(piece).toEqual(copy)
  })
})
