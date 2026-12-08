// Reads a CAR v1 the way a node that takes an import does: its one root, and every block checked against its content id. The fixture's gateway is
// `gateway.mjs`; this file only holds the reader, so neither grows past what a file may.
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'

/** One varint of a CAR and the offset after it. */
function readVarint (bytes, from) {
  let value = 0
  for (let at = 0; at < 9; at += 1) {
    const byte = bytes[from + at]
    if (byte === undefined) throw new Error('a varint is cut short')
    value += (byte & 0x7f) * 2 ** (7 * at)
    if ((byte & 0x80) === 0) return { value, next: from + at + 1 }
  }
  throw new Error('a varint is too long')
}

/** A dag-cbor value of the kinds a CAR header holds (unsigned integers, byte strings, text, arrays, maps and CID tags), and the offset after it; a CID is `{ cid }`. */
function readCbor (bytes, from) {
  const head = bytes[from]
  const type = head >> 5
  const info = head & 0x1f
  let at = from + 1
  let length = info
  if (info === 24) { length = bytes[at]; at += 1 } else if (info > 24) throw new Error('a length this reader does not take')
  if (type === 0) return { value: length, next: at }
  if (type === 2) return { value: bytes.subarray(at, at + length), next: at + length }
  if (type === 3) return { value: new TextDecoder().decode(bytes.subarray(at, at + length)), next: at + length }
  if (type === 4) {
    const items = []
    for (let index = 0; index < length; index += 1) { const item = readCbor(bytes, at); items.push(item.value); at = item.next }
    return { value: items, next: at }
  }
  if (type === 5) {
    const map = {}
    for (let index = 0; index < length; index += 1) { const key = readCbor(bytes, at); const item = readCbor(bytes, key.next); map[key.value] = item.value; at = item.next }
    return { value: map, next: at }
  }
  if (type === 6 && length === 42) {
    const inner = readCbor(bytes, at)
    return { value: { cid: CID.decode(inner.value.subarray(1)) }, next: inner.next }
  }
  throw new Error('a value this reader does not take')
}

/** A CAR v1 read whole: its one root, and every block checked against its CID. Throws on anything else. */
export async function readCar (bytes) {
  const header = readVarint(bytes, 0)
  const decoded = readCbor(bytes, header.next).value
  if (decoded.version !== 1 || !Array.isArray(decoded.roots) || decoded.roots.length !== 1) throw new Error('the CAR must be a v1 with one root')
  const sections = new Map()
  let at = header.next + header.value
  while (at < bytes.length) {
    const length = readVarint(bytes, at)
    const section = bytes.subarray(length.next, length.next + length.value)
    const [cid, data] = CID.decodeFirst(section)
    if (!(await sha256.digest(data)).bytes.every((byte, index) => byte === cid.multihash.bytes[index])) throw new Error('a block is not its CID')
    sections.set(cid.toString(), data)
    at = length.next + length.value
  }
  return { root: decoded.roots[0].cid.toString(), sections }
}
