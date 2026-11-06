import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { carRoot } from '../car-root.js'
import { carOf } from './car.test-helpers.js'

const raw = async (text: string): Promise<{ cid: CID, bytes: Uint8Array }> => {
  const bytes = new TextEncoder().encode(text)
  return { cid: CID.createV1(0x55, await sha256.digest(bytes)), bytes }
}
const hex = (value: string): Uint8Array => Uint8Array.from(Buffer.from(value, 'hex'))
const withHeader = (header: number[]): Uint8Array => Uint8Array.from([header.length, ...header, 1, 2, 3])

describe('the root a CAR names', () => {
  it('is the one root of its header, as a base32 CIDv1', async () => {
    const block = await raw('hello')
    expect(carRoot(carOf([block.cid], [[block.cid, block.bytes]]))).toEqual({ ok: true, cid: block.cid.toString() })
  })

  it('reads the CAR the module\'s vectors import', () => {
    const car = hex('3aa265726f6f747381d82a582500015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b98246776657273696f6e0129015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b982468656c6c6f')
    expect(carRoot(car)).toEqual({ ok: true, cid: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq' })
  })

  it('reads a header whose keys come in the other order', async () => {
    const block = await raw('either order')
    const text = (value: string): number[] => [...new TextEncoder().encode(value)]
    const swapped = [0xa2, 0x67, ...text('version'), 0x01, 0x65, ...text('roots'), 0x81, 0xd8, 0x2a, 0x58, block.cid.bytes.length + 1, 0, ...block.cid.bytes]
    expect(carRoot(Uint8Array.from([swapped.length, ...swapped]))).toEqual({ ok: true, cid: block.cid.toString() })
  })

  it('refuses a CAR that names no root or several', async () => {
    const [one, two] = await Promise.all([raw('one'), raw('two')])
    const none = carRoot(carOf([], []))
    expect(none).toMatchObject({ ok: false })
    expect(carRoot(carOf([one.cid, two.cid], [[one.cid, one.bytes]]))).toEqual({ ok: false, reason: 'the CAR names 2 roots, and an import takes one' })
  })

  it('refuses what does not begin with a header', () => {
    for (const bytes of [new Uint8Array(0), Uint8Array.from([0]), Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), Uint8Array.from([0x80, 0x40, 0xa2])]) {
      expect(carRoot(bytes), String(bytes)).toEqual({ ok: false, reason: 'the CAR does not start with a header' })
    }
  })

  it('refuses a header that is not the two-entry map of a CAR v1', async () => {
    const { cid } = await raw('a header')
    const cidBytes = [0xd8, 0x2a, 0x58, cid.bytes.length + 1, 0, ...cid.bytes]
    const text = (value: string): number[] => [...new TextEncoder().encode(value)]
    const roots = [0x65, ...text('roots'), 0x81, ...cidBytes]
    const version = (value: number): number[] => [0x67, ...text('version'), value]
    expect(carRoot(withHeader([0xa1, ...roots]))).toMatchObject({ ok: false })
    expect(carRoot(withHeader([0x82, ...roots, ...version(1)]))).toMatchObject({ ok: false })
    expect(carRoot(withHeader([0xa2, ...roots, ...version(2)]))).toEqual({ ok: false, reason: 'the version is not 1' })
    expect(carRoot(withHeader([0xa2, ...roots, 0x66, ...text('other!'), 1]))).toEqual({ ok: false, reason: 'a key of the header is repeated or unknown' })
    expect(carRoot(withHeader([0xa2, ...roots, ...roots]))).toEqual({ ok: false, reason: 'a key of the header is repeated or unknown' })
    expect(carRoot(withHeader([0xa2, ...roots, ...version(1), 0]))).toEqual({ ok: false, reason: 'the header has bytes after its map' })
  })

  it('refuses a root that is not a CID in the form a CAR writer makes', async () => {
    const { cid } = await raw('a root')
    const text = (value: string): number[] => [...new TextEncoder().encode(value)]
    const version = [0x67, ...text('version'), 1]
    const header = (root: number[]): Uint8Array => withHeader([0xa2, 0x65, ...text('roots'), 0x81, ...root, ...version])
    expect(carRoot(header([0x58, 3, 1, 2, 3]))).toEqual({ ok: false, reason: 'a root is not a CID' })
    expect(carRoot(header([0xd8, 0x2a, 0x58, cid.bytes.length + 1, 7, ...cid.bytes]))).toEqual({ ok: false, reason: 'a root lacks the zero byte before its CID' })
    expect(carRoot(header([0xd8, 0x2a, 0x58, cid.bytes.length + 2, 0, ...cid.bytes, 9]))).toEqual({ ok: false, reason: 'a root has bytes after its CID' })
    expect(carRoot(header([0xd8, 0x2a, 0x58, 4, 0, 1, 2, 3]))).toEqual({ ok: false, reason: 'a root is not a CID' })
    expect(carRoot(header([0xd8, 0x2a, 0x58, 200, 0, 1]))).toEqual({ ok: false, reason: 'a root is not a byte string that fits the header' })
  })
})
