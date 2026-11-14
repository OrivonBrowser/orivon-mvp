// How EthStorage packs a piece of a file into an EIP-4844 blob (the Optimism blob encoding, version 0). A blob is 4096 field elements of
// 32 bytes, each with its two top bits clear, so every element is below the BLS12-381 scalar modulus. The payload fills 1024 rounds of four
// elements and 127 bytes a round, laid out 31 + 1 + 31 + 1 + 31 + 1 + 31: the 31-byte groups are the last 31 bytes of the four elements, and
// the three single bytes x, y and z are spread over the six free bits of the first byte of each (x's low six bits, y's low four with x's top
// two, z's low six, y's high four with z's top two). The first four payload bytes are a header: version 0, then the data's length in three
// bytes. The commitment of this blob, hashed, is what Ethereum keeps (its first 24 bytes) for the piece.

export const BLOB_BYTES = 131_072
export const ROUNDS = 1024
/** What one piece can hold: 1024 rounds of 127 bytes, less the 4-byte header. */
export const MAX_PIECE_BYTES = ROUNDS * 127 - 4

/** The 131072-byte blob of a piece of at most `MAX_PIECE_BYTES`. */
export function encodeBlob (data: Uint8Array): Uint8Array {
  if (!(data instanceof Uint8Array)) throw new TypeError('a piece is a Uint8Array')
  if (data.length > MAX_PIECE_BYTES) throw new RangeError(`a piece holds at most ${String(MAX_PIECE_BYTES)} bytes, not ${String(data.length)}`)
  const stream = new Uint8Array(ROUNDS * 127)
  stream[1] = (data.length >> 16) & 0xff
  stream[2] = (data.length >> 8) & 0xff
  stream[3] = data.length & 0xff
  stream.set(data, 4)
  const blob = new Uint8Array(BLOB_BYTES)
  for (let round = 0; round < ROUNDS; round++) {
    const from = round * 127
    const to = round * 128
    const x = stream[from + 31] ?? 0
    const y = stream[from + 63] ?? 0
    const z = stream[from + 95] ?? 0
    blob[to] = x & 0x3f
    blob.set(stream.subarray(from, from + 31), to + 1)
    blob[to + 32] = (y & 0x0f) | ((x & 0xc0) >> 2)
    blob.set(stream.subarray(from + 32, from + 63), to + 33)
    blob[to + 64] = z & 0x3f
    blob.set(stream.subarray(from + 64, from + 95), to + 65)
    blob[to + 96] = ((z & 0xc0) >> 2) | ((y & 0xf0) >> 4)
    blob.set(stream.subarray(from + 96, from + 127), to + 97)
  }
  return blob
}
