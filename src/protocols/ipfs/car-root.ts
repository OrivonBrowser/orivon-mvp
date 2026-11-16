// The root a CAR (v1) names, read from its header and nothing else: the one place Orivon decodes a CAR that a page
// built, so the content id it is handed back is the one the file itself names. The blocks are the node's to check.

import { CID } from 'multiformats/cid'
import { canonicalCid } from './names.js'

/** The longest header read; one naming a single root is under 100 bytes. */
const MAX_HEADER_BYTES = 4096
const MAX_ROOTS = 16
/** dag-cbor: a map of two entries, the major types of the pieces a header is made of, and the tag of a CID. */
const MAP_OF_TWO = 0xa2
const TEXT = 0x60
const ARRAY = 0x80
const BYTES = 0x40
const CID_TAG = [0xd8, 0x2a] as const
/** A byte string holds a CID with a zero byte in front of it. */
const IDENTITY_PREFIX = 0

export type CarRoot =
  | { readonly ok: true, readonly cid: string }
  | { readonly ok: false, readonly reason: string }

const refuse = (reason: string): CarRoot => ({ ok: false, reason })

/** A varint of at most five bytes, and the offset after it. */
export function varint (bytes: Uint8Array, from: number): { readonly value: number, readonly next: number } | undefined {
  let value = 0
  for (let at = 0; at < 5; at += 1) {
    const byte = bytes[from + at]
    if (byte === undefined) return undefined
    value += (byte & 0x7f) * 2 ** (7 * at)
    if ((byte & 0x80) === 0) return { value, next: from + at + 1 }
  }
  return undefined
}

/** Reads the list of roots out of the header, which holds `{ roots, version: 1 }` in either key order, in the form a CAR writer makes it, or says why not. */
function rootsOf (header: Uint8Array): readonly string[] | string {
  let at = 0
  const take = (): number | undefined => header[at++]
  if (take() !== MAP_OF_TWO) return 'the header is not a map of two entries'
  let roots: string[] | undefined
  let version = false
  for (let entry = 0; entry < 2; entry += 1) {
    const head = take()
    if (head === undefined || head < TEXT || head > TEXT + 23) return 'a key of the header is not a short text'
    const key = new TextDecoder().decode(header.subarray(at, at + head - TEXT))
    at += head - TEXT
    if (key === 'version' && !version) {
      if (take() !== 1) return 'the version is not 1'
      version = true
    } else if (key === 'roots' && roots === undefined) {
      const count = take()
      if (count === undefined || count < ARRAY || count > ARRAY + MAX_ROOTS) return 'the roots are not a short list'
      roots = []
      for (let root = 0; root < count - ARRAY; root += 1) {
        if (take() !== CID_TAG[0] || take() !== CID_TAG[1]) return 'a root is not a CID'
        const size = take()
        const length = size === undefined ? undefined : size === 0x58 ? take() : size > BYTES && size <= BYTES + 23 ? size - BYTES : undefined
        if (length === undefined || length === 0 || at + length > header.length) return 'a root is not a byte string that fits the header'
        const payload = header.subarray(at, at + length)
        at += length
        if (payload[0] !== IDENTITY_PREFIX) return 'a root lacks the zero byte before its CID'
        try {
          const [cid, rest] = CID.decodeFirst(payload.subarray(1))
          if (rest.length !== 0) return 'a root has bytes after its CID'
          const canonical = canonicalCid(cid.toString())
          if (canonical === undefined) return 'a root is not a CID'
          roots.push(canonical)
        } catch {
          return 'a root is not a CID'
        }
      }
    } else return 'a key of the header is repeated or unknown'
  }
  if (at !== header.length) return 'the header has bytes after its map'
  return roots ?? 'the header names no roots'
}

/** The one root of `car`, as a base32 CIDv1: a CAR that is cut, whose header is not a CAR v1's, or that names no root or several is refused with the reason. */
export function carRoot (car: Uint8Array): CarRoot {
  const length = varint(car, 0)
  if (length === undefined || length.value === 0 || length.value > MAX_HEADER_BYTES || length.next + length.value > car.length) return refuse('the CAR does not start with a header')
  const roots = rootsOf(car.subarray(length.next, length.next + length.value))
  if (typeof roots === 'string') return refuse(roots)
  return roots.length === 1 ? { ok: true, cid: roots[0] as string } : refuse(`the CAR names ${String(roots.length)} roots, and an import takes one`)
}
