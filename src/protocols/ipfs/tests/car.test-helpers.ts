import { CID } from 'multiformats/cid'
import type { Dag } from './dag.test-helpers.js'

function varint (value: number): number[] {
  const out: number[] = []
  let rest = value
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  out.push(rest)
  return out
}

const text = (value: string): number[] => [...new TextEncoder().encode(value)]

/** The header of a CAR v1 as a writer makes it: `{ roots: [...], version: 1 }`, dag-cbor, in the canonical key order. */
export function carHeader (roots: readonly CID[]): Uint8Array {
  const cbor = [0xa2, 0x65, ...text('roots'), 0x80 + roots.length, ...roots.flatMap((root) => [0xd8, 0x2a, 0x58, root.bytes.length + 1, 0, ...root.bytes]), 0x67, ...text('version'), 0x01]
  return Uint8Array.from([...varint(cbor.length), ...cbor])
}

/** A CAR whose header names `roots` and that carries `blocks`, in the order given. */
export function carOf (roots: readonly CID[], blocks: ReadonlyArray<readonly [CID, Uint8Array]>): Uint8Array {
  const parts: Uint8Array[] = [carHeader(roots)]
  for (const [cid, bytes] of blocks) parts.push(Uint8Array.from(varint(cid.bytes.length + bytes.length)), cid.bytes, bytes)
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

/** The CAR of a whole DAG, root block first. */
export function carOfDag (dag: Dag): Uint8Array {
  const root = dag.root.toString()
  const rootBlock = dag.blocks.get(root)
  if (rootBlock === undefined) throw new Error('the DAG has no root block')
  return carOf([dag.root], [[dag.root, rootBlock], ...[...dag.blocks].filter(([cid]) => cid !== root).map(([cid, bytes]): [CID, Uint8Array] => [CID.parse(cid), bytes])])
}
