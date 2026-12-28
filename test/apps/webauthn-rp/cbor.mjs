// Decodes the CBOR a WebAuthn attestation object and COSE key use: integers, byte and text strings, arrays and maps. Maps come
// back as Map, byte strings as Buffer. No library: the relying party this fixture stands for would use one.

/** @returns {{ value: unknown, end: number }} the item at `offset` and where it ends. */
export function decodeCbor (bytes, offset = 0) {
  const initial = bytes[offset]
  if (initial === undefined) throw new Error('cbor: ran out of bytes')
  const major = initial >> 5
  const info = initial & 0x1f
  let length = info
  let cursor = offset + 1
  if (info === 24) { length = bytes[cursor]; cursor += 1 } else if (info === 25) { length = bytes.readUInt16BE(cursor); cursor += 2 } else if (info === 26) { length = bytes.readUInt32BE(cursor); cursor += 4 } else if (info > 26) throw new Error('cbor: unsupported length')
  if (major === 0) return { value: length, end: cursor }
  if (major === 1) return { value: -1 - length, end: cursor }
  if (major === 2) return { value: Buffer.from(bytes.subarray(cursor, cursor + length)), end: cursor + length }
  if (major === 3) return { value: bytes.subarray(cursor, cursor + length).toString('utf8'), end: cursor + length }
  if (major === 4) {
    const items = []
    for (let i = 0; i < length; i++) {
      const item = decodeCbor(bytes, cursor)
      items.push(item.value)
      cursor = item.end
    }
    return { value: items, end: cursor }
  }
  if (major === 5) {
    const entries = new Map()
    for (let i = 0; i < length; i++) {
      const key = decodeCbor(bytes, cursor)
      const value = decodeCbor(bytes, key.end)
      entries.set(key.value, value.value)
      cursor = value.end
    }
    return { value: entries, end: cursor }
  }
  throw new Error('cbor: unsupported type')
}
