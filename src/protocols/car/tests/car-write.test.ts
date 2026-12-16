import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { carHeader, carOf } from '../car-write.js'
import { carRoot } from '../../../packages/ipfs/library/car-root.js'
import { blocksOfCar } from '../../../packages/ipfs/library/tests/car.test-helpers.js'

const raw = async (text: string): Promise<{ cid: CID, bytes: Uint8Array }> => {
  const bytes = new TextEncoder().encode(text)
  return { cid: CID.createV1(0x55, await sha256.digest(bytes)), bytes }
}
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

describe('a CAR as a writer makes it', () => {
  it('writes the bytes of a CAR another implementation made for the same block', async () => {
    const block = await raw('hello')
    expect(hex(carOf([block.cid], [[block.cid, block.bytes]]))).toBe('3aa265726f6f747381d82a582500015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b98246776657273696f6e0129015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b982468656c6c6f')
  })

  it('names its root where a reader looks for it, and holds each block under its own CID', async () => {
    const [one, two, three] = await Promise.all([raw('one'), raw('two'), raw('three')])
    const car = carOf([one.cid], [[one.cid, one.bytes], [two.cid, two.bytes], [three.cid, three.bytes]])
    expect(carRoot(car)).toEqual({ ok: true, cid: one.cid.toString() })
    expect(blocksOfCar(car)).toEqual([[one.cid.toString(), one.bytes], [two.cid.toString(), two.bytes], [three.cid.toString(), three.bytes]])
  })

  it('keeps the blocks in the order given and writes a header of any number of roots', async () => {
    const [one, two] = await Promise.all([raw('first'), raw('second')])
    expect(blocksOfCar(carOf([two.cid], [[two.cid, two.bytes], [one.cid, one.bytes]])).map(([cid]) => cid)).toEqual([two.cid.toString(), one.cid.toString()])
    expect(carRoot(carOf([one.cid, two.cid], []))).toEqual({ ok: false, reason: 'the CAR names 2 roots, and an import takes one' })
    expect(hex(carHeader([]))).toBe('11a265726f6f7473806776657273696f6e01')
  })

  it('writes a length of more than one byte for a block of more than 127 bytes', async () => {
    const big = new Uint8Array(70_000).fill(7)
    const cid = CID.createV1(0x55, await sha256.digest(big))
    const car = carOf([cid], [[cid, big]])
    expect(blocksOfCar(car)).toEqual([[cid.toString(), big]])
    expect(car.length).toBe(carHeader([cid]).length + 3 + cid.bytes.length + big.length)
  })

  it('writes a CAR of several mebibytes without building it from one byte at a time', async () => {
    const piece = new Uint8Array(512 * 1024).fill(3)
    const cid = CID.createV1(0x55, await sha256.digest(piece))
    const started = Date.now()
    const car = carOf([cid], Array.from({ length: 8 }, () => [cid, piece] as const))
    expect(car.length).toBeGreaterThan(4 * 1024 * 1024)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
