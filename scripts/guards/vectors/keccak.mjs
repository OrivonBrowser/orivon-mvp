// Keccak-256 (the original padding, as Ethereum uses it) from the FIPS 202 permutation, with node:crypto's
// absence of it as the reason it exists: node:crypto has SHA3-256, whose padding byte differs, so its digest of
// the same message is another value. The rotation offsets and round constants are generated from the
// specification's own recurrences, not copied from a table.

const MASK = (1n << 64n) - 1n
const RATE = 136
const ROUNDS = 24

const rotl = (value, by) => by === 0 ? value : ((value << BigInt(by)) | (value >> BigInt(64 - by))) & MASK

/** FIPS 202 algorithm 5: the bit rc(t) of the round-constant LFSR. */
function lfsrBit (t) {
  if (t % 255 === 0) return 1
  let state = [1, 0, 0, 0, 0, 0, 0, 0]
  for (let step = 1; step <= t % 255; step++) {
    state = [0, ...state]
    for (const tap of [0, 4, 5, 6]) state[tap] ^= state[8]
    state = state.slice(0, 8)
  }
  return state[0]
}

const ROUND_CONSTANTS = Array.from({ length: ROUNDS }, (_, round) => {
  let constant = 0n
  for (let j = 0; j <= 6; j++) constant |= BigInt(lfsrBit(j + 7 * round)) << BigInt(2 ** j - 1)
  return constant
})

/** FIPS 202 algorithm 2: the rotation of lane (x, y), walked along the cycle (1, 0) -> (y, 2x + 3y). */
const OFFSETS = (() => {
  const offsets = new Array(25).fill(0)
  let [x, y] = [1, 0]
  for (let t = 0; t < ROUNDS; t++) {
    offsets[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64
    ;[x, y] = [y, (2 * x + 3 * y) % 5]
  }
  return offsets
})()

function permute (lanes) {
  for (let round = 0; round < ROUNDS; round++) {
    const columns = Array.from({ length: 5 }, (_, x) => lanes[x] ^ lanes[x + 5] ^ lanes[x + 10] ^ lanes[x + 15] ^ lanes[x + 20])
    for (let x = 0; x < 5; x++) {
      const mix = columns[(x + 4) % 5] ^ rotl(columns[(x + 1) % 5], 1)
      for (let y = 0; y < 5; y++) lanes[x + 5 * y] ^= mix
    }
    const moved = new Array(25)
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(lanes[x + 5 * y], OFFSETS[x + 5 * y])
    }
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) lanes[x + 5 * y] = moved[x + 5 * y] ^ (~moved[((x + 1) % 5) + 5 * y] & MASK & moved[((x + 2) % 5) + 5 * y])
    }
    lanes[0] ^= ROUND_CONSTANTS[round]
  }
}

/** @param {Uint8Array | string} data text is taken as UTF-8 @returns {Buffer} 32 bytes */
export function keccak256 (data) {
  const message = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
  const padded = Buffer.alloc(Math.ceil((message.length + 1) / RATE) * RATE)
  message.copy(padded)
  padded[message.length] ^= 0x01
  padded[padded.length - 1] ^= 0x80
  const lanes = new Array(25).fill(0n)
  for (let offset = 0; offset < padded.length; offset += RATE) {
    for (let lane = 0; lane < RATE / 8; lane++) lanes[lane] ^= padded.readBigUInt64LE(offset + 8 * lane)
    permute(lanes)
  }
  const out = Buffer.alloc(32)
  for (let lane = 0; lane < 4; lane++) out.writeBigUInt64LE(lanes[lane], 8 * lane)
  return out
}

export const keccak256Hex = (data) => keccak256(data).toString('hex')
