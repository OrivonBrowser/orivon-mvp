// Encoders for a SHA-256 digest in the forms another writer may use, written here on their own so that a mistake in the reader's decoders does not cancel out.
export function base32 (bytes: Uint8Array): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let out = ''
  let bits = 0
  let held = 0
  for (const byte of bytes) {
    held = (held << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += alphabet.charAt((held >> bits) & 31)
    }
    held &= (1 << bits) - 1
  }
  return bits > 0 ? out + alphabet.charAt((held << (5 - bits)) & 31) : out
}

export function base58 (bytes: Uint8Array): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let value = BigInt(`0x${Buffer.from(bytes).toString('hex')}`)
  let out = ''
  for (; value > 0n; value /= 58n) out = alphabet.charAt(Number(value % 58n)) + out
  return out
}

/** A CIDv1 in base32 of a SHA-256 digest, with the codec `0x55` (raw bytes) or `0x70` (a DAG node). */
export const cidV1 = (digest: Uint8Array, codec = 0x55): string => `b${base32(Uint8Array.from([1, codec, 0x12, 0x20, ...digest]))}`
export const cidV0 = (digest: Uint8Array): string => base58(Uint8Array.from([0x12, 0x20, ...digest]))
