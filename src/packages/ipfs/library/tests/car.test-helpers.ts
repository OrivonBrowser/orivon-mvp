import { CID } from 'multiformats/cid'
import { carOf } from '../../../../protocols/car/car-write.js'
import type { Dag } from './dag.test-helpers.js'

export { carHeader, carOf } from '../../../../protocols/car/car-write.js'

/** The CAR of a whole DAG, root block first. */
export function carOfDag (dag: Dag): Uint8Array {
  const root = dag.root.toString()
  const rootBlock = dag.blocks.get(root)
  if (rootBlock === undefined) throw new Error('the DAG has no root block')
  return carOf([dag.root], [[dag.root, rootBlock], ...[...dag.blocks].filter(([cid]) => cid !== root).map(([cid, bytes]): [CID, Uint8Array] => [CID.parse(cid), bytes])])
}

function readVarint (bytes: Uint8Array, from: number): { readonly value: number, readonly next: number } {
  let value = 0
  for (let at = 0; ; at += 1) {
    const byte = bytes[from + at]
    if (byte === undefined) throw new Error('the CAR ends inside a length')
    value += (byte & 0x7f) * 2 ** (7 * at)
    if ((byte & 0x80) === 0) return { value, next: from + at + 1 }
  }
}

/** The blocks of a CAR in the order it holds them, by reading it back as a node would; the header is skipped. */
export function blocksOfCar (car: Uint8Array): Array<readonly [string, Uint8Array]> {
  const header = readVarint(car, 0)
  const out: Array<readonly [string, Uint8Array]> = []
  let at = header.next + header.value
  while (at < car.length) {
    const frame = readVarint(car, at)
    if (frame.next + frame.value > car.length) throw new Error('the CAR ends inside a block')
    const [cid, bytes] = CID.decodeFirst(car.subarray(frame.next, frame.next + frame.value))
    out.push([cid.toString(), bytes])
    at = frame.next + frame.value
  }
  return out
}
