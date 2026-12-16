// A CAR (v1) as a writer makes it: a header naming the roots in dag-cbor's canonical key order, then each block as the length of its CID and bytes, its CID
// and its bytes. A reader that checks every block against its CID, as the node's import does, takes what this writes. CIDs are a few dozen bytes.
import type { CID } from 'multiformats/cid'

function varint (value: number): Uint8Array {
  const out: number[] = []
  let rest = value
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  out.push(rest)
  return Uint8Array.from(out)
}

const text = (value: string): number[] => [...new TextEncoder().encode(value)]

function joined (parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** The header of a CAR v1: `{ roots: [...], version: 1 }`, dag-cbor, with its length in front. */
export function carHeader (roots: readonly CID[]): Uint8Array {
  const cbor = Uint8Array.from([0xa2, 0x65, ...text('roots'), 0x80 + roots.length, ...roots.flatMap((root) => [0xd8, 0x2a, 0x58, root.bytes.length + 1, 0, ...root.bytes]), 0x67, ...text('version'), 0x01])
  return joined([varint(cbor.length), cbor])
}

/** A CAR whose header names `roots` and that carries `blocks`, in the order given. */
export function carOf (roots: readonly CID[], blocks: ReadonlyArray<readonly [CID, Uint8Array]>): Uint8Array {
  const parts: Uint8Array[] = [carHeader(roots)]
  for (const [cid, bytes] of blocks) parts.push(varint(cid.bytes.length + bytes.length), cid.bytes, bytes)
  return joined(parts)
}
