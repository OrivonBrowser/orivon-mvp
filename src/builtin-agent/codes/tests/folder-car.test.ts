import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { carRoot } from '../../../packages/ipfs/library/car-root.js'
import { carOfFolder } from '../folder-car.js'
import type { FolderFile } from '../folder-car.js'
import { blocksOfCar } from '../../../packages/ipfs/library/tests/car.test-helpers.js'
import { buildDag } from '../../../packages/ipfs/library/tests/dag.test-helpers.js'

const encoded = (files: Record<string, string>): FolderFile[] => Object.entries(files).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) }))

const SITE = { 'index.html': '<h1>Garden notes</h1>\n', 'style.css': 'body { margin: 2rem }\n', 'assets/app.js': 'console.log("hello")\n' }

describe('a folder as the CAR an import takes', () => {
  it('comes to the content id the tests\' own DAG builder gives the same files', async () => {
    const made = await carOfFolder(encoded(SITE))
    expect(made.cid).toBe((await buildDag(SITE)).root.toString())
  })

  it('comes to the same content id however the files are ordered, and to another when a byte differs', async () => {
    const forward = await carOfFolder(encoded(SITE))
    const reversed = await carOfFolder(encoded(SITE).reverse())
    expect(reversed.cid).toBe(forward.cid)
    expect(reversed.car).toEqual(forward.car)
    expect((await carOfFolder(encoded({ ...SITE, 'style.css': 'body { margin: 3rem }\n' }))).cid).not.toBe(forward.cid)
    expect((await carOfFolder(encoded(SITE))).car).toEqual(forward.car)
  })

  it('names its one root in the header, holds the root block first and every block of the DAG under its own CID once', async () => {
    const made = await carOfFolder(encoded(SITE))
    expect(carRoot(made.car)).toEqual({ ok: true, cid: made.cid })
    const blocks = blocksOfCar(made.car)
    expect(blocks[0]?.[0]).toBe(made.cid)
    expect(new Set(blocks.map(([cid]) => cid)).size).toBe(blocks.length)
    expect(made.blocks).toBe(blocks.length)
    for (const [cid, bytes] of blocks) {
      const parsed = CID.parse(cid)
      expect(parsed.multihash.digest, cid).toEqual((await sha256.digest(bytes)).digest)
    }
    const expected = await buildDag(SITE)
    expect(new Map(blocks)).toEqual(expected.blocks)
  })

  it('splits a file of more than one chunk as the DAG builder does', async () => {
    const big = { 'index.html': 'x', 'video.bin': 'abcdefghij'.repeat(30_000) }
    const made = await carOfFolder(encoded(big))
    const expected = await buildDag(big)
    expect(made.cid).toBe(expected.root.toString())
    expect(new Map(blocksOfCar(made.car))).toEqual(expected.blocks)
    expect(blocksOfCar(made.car).length).toBeGreaterThan(4)
  }, 30_000)

  it('keeps bytes that are not text as they are', async () => {
    const bytes = Uint8Array.from([0, 255, 128, 10, 13, 0, 1])
    const made = await carOfFolder([{ path: 'logo.bin', bytes }])
    expect(made.cid).toBe((await buildDag({ 'logo.bin': bytes })).root.toString())
  })

  it('has no content id to make for a folder with no file', async () => {
    await expect(carOfFolder([])).rejects.toThrow('no files')
  })
})
