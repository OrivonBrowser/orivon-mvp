import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { identity } from 'multiformats/hashes/identity'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import { blockKey, carBlockReader, readCarFolder } from '../car-blocks.js'
import { openPath } from '../unixfs.js'
import { carOf, carOfDag } from './car.test-helpers.js'
import { buildDag } from './dag.test-helpers.js'
import type { Dag } from './dag.test-helpers.js'

const BOUNDS = { maxBlocks: 4096, maxBlockBytes: 983_040 }
const SITE = { 'index.html': '<h1>Garden</h1>', 'style.css': 'body { margin: 2rem }', 'assets/app.js': 'console.log("hi")' }
const signal = new AbortController().signal
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const refused = (reason: RegExp | string): { ok: false, reason: string } => ({ ok: false, reason: expect.stringMatching(reason) as unknown as string })

/** The CAR of `dag` without the blocks `without` names (a prefix of a content id is enough), or with `extra` after them. */
function carWith (dag: Dag, without: (cid: string) => boolean = () => false, extra: ReadonlyArray<readonly [CID, Uint8Array]> = []): Uint8Array {
  const blocks = [...dag.blocks].filter(([cid]) => !without(cid)).map(([cid, bytes]): readonly [CID, Uint8Array] => [CID.parse(cid), bytes])
  return carOf([dag.root], [...blocks, ...extra])
}

/** The first leaf of the DAG that is a raw block: the bytes of one file. */
const aLeaf = (dag: Dag): string => [...dag.blocks.keys()].find((cid) => CID.parse(cid).code === raw.code) as string

describe('a folder read from a CAR in memory', () => {
  it('holds every block of a good folder, under the root it names', async () => {
    const dag = await buildDag(SITE)
    const read = await readCarFolder(carOfDag(dag), BOUNDS)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.folder.cid).toBe(dag.root.toString())
    expect(new Map(read.folder.blocks)).toEqual(dag.blocks)
  })

  it('serves its files as a node would: the index at the root, a file by its path, a folder without an index as a listing', async () => {
    const dag = await buildDag({ ...SITE, 'docs/readme.txt': 'read me' })
    const read = await readCarFolder(carOfDag(dag), BOUNDS)
    if (!read.ok) throw new Error(read.reason)
    const reader = carBlockReader(read.folder)
    const open = async (path: string) => await openPath(reader, read.folder.root, path, undefined, signal, () => {})
    const body = async (path: string): Promise<string> => {
      const file = await open(path)
      const parts: Uint8Array[] = []
      for await (const chunk of file.body) parts.push(chunk)
      return text(Buffer.concat(parts))
    }
    expect(await body('/')).toBe('<h1>Garden</h1>')
    expect(await body('/assets/app.js')).toBe('console.log("hi")')
    expect((await open('/assets/app.js')).servedPath).toBe('/assets/app.js')
    expect((await open('/docs/')).listing).toBe(true)
    await expect(open('/nope.html')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('takes a file as its root and serves it as the index', async () => {
    const dag = await buildDag({ 'only.html': '<p>one file</p>' }, { wrapWithDirectory: false })
    const read = await readCarFolder(carOfDag(dag), BOUNDS)
    if (!read.ok) throw new Error(read.reason)
    const file = await openPath(carBlockReader(read.folder), read.folder.root, '/', undefined, signal, () => {})
    const parts: Uint8Array[] = []
    for await (const chunk of file.body) parts.push(chunk)
    expect(text(Buffer.concat(parts))).toBe('<p>one file</p>')
  })

  it('takes a root whose content id is the version 0 form, which a CAR written by an older node names', async () => {
    const dag = await buildDag(SITE, { cidVersion: 0, rawLeaves: false })
    expect(dag.root.version).toBe(0)
    const read = await readCarFolder(carOfDag(dag), BOUNDS)
    expect(read).toMatchObject({ ok: true, folder: { cid: dag.root.toV1().toString() } })
  })

  it('takes a block sent twice, which is the same bytes by its hash, and a link whose block is inside its content id', async () => {
    const dag = await buildDag(SITE)
    const leaf = aLeaf(dag)
    expect((await readCarFolder(carWith(dag, () => false, [[CID.parse(leaf), dag.blocks.get(leaf) as Uint8Array]]), BOUNDS)).ok).toBe(true)

    const inline = new TextEncoder().encode('inline')
    const inlineCid = CID.createV1(raw.code, identity.digest(inline))
    const folder = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('index.html', inline.length, inlineCid)]))
    const root = CID.createV1(dagPb.code, await sha256.digest(folder))
    const read = await readCarFolder(carOf([root], [[root, folder]]), BOUNDS)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.folder.blocks.get(blockKey(inlineCid))).toEqual(inline)
  })

  it('refuses a block that does not hash to its content id, whichever block it is', async () => {
    const dag = await buildDag(SITE)
    for (const [cid, bytes] of dag.blocks) {
      const tampered = new Map(dag.blocks)
      const flipped = Uint8Array.from(bytes)
      flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 1
      tampered.set(cid, flipped)
      const car = carOf([dag.root], [...tampered].map(([key, value]): readonly [CID, Uint8Array] => [CID.parse(key), value]))
      expect(await readCarFolder(car, BOUNDS), cid).toEqual(refused('does not hash'))
    }
  })

  it('refuses a CAR that names no root or two', async () => {
    const dag = await buildDag(SITE)
    const blocks = [...dag.blocks].map(([cid, bytes]): readonly [CID, Uint8Array] => [CID.parse(cid), bytes])
    expect(await readCarFolder(carOf([dag.root, CID.parse(aLeaf(dag))], blocks), BOUNDS)).toEqual(refused('2 roots'))
    expect(await readCarFolder(carOf([], blocks), BOUNDS)).toMatchObject({ ok: false })
    expect(await readCarFolder(new Uint8Array(0), BOUNDS)).toMatchObject({ ok: false })
  })

  it('refuses a CAR missing a block under the root, or its root block', async () => {
    const dag = await buildDag(SITE)
    expect(await readCarFolder(carWith(dag, (cid) => cid === aLeaf(dag)), BOUNDS)).toEqual(refused('missing'))
    expect(await readCarFolder(carWith(dag, (cid) => cid === dag.root.toString()), BOUNDS)).toEqual(refused('no block for its root'))
  })

  it('refuses a CAR with a block no link leads to', async () => {
    const dag = await buildDag(SITE)
    const stray = new TextEncoder().encode('nobody links here')
    const strayCid = CID.createV1(raw.code, await sha256.digest(stray))
    expect(await readCarFolder(carWith(dag, () => false, [[strayCid, stray]]), BOUNDS)).toEqual(refused('not under its root'))
  })

  it('refuses a CAR cut inside a block, one with a length that overruns it and one whose block is no content id', async () => {
    const car = carOfDag(await buildDag(SITE))
    expect(await readCarFolder(car.subarray(0, car.length - 3), BOUNDS)).toEqual(refused('cut'))
    expect(await readCarFolder(Uint8Array.from([...car, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]), BOUNDS)).toEqual(refused('cut'))
    expect(await readCarFolder(Uint8Array.from([...car, 0]), BOUNDS)).toEqual(refused('cut'))
    expect(await readCarFolder(Uint8Array.from([...car, 3, 0xff, 0xff, 0xff]), BOUNDS)).toEqual(refused('content id'))
  })

  it('refuses a CAR with more blocks than the bound, a block sent twice counted each time, and a block over the bound', async () => {
    const dag = await buildDag(SITE)
    const car = carOfDag(dag)
    expect((await readCarFolder(car, { ...BOUNDS, maxBlocks: dag.blocks.size })).ok).toBe(true)
    expect(await readCarFolder(car, { ...BOUNDS, maxBlocks: dag.blocks.size - 1 })).toEqual(refused('more than'))
    const leaf = aLeaf(dag)
    expect(await readCarFolder(carWith(dag, () => false, [[CID.parse(leaf), dag.blocks.get(leaf) as Uint8Array]]), { ...BOUNDS, maxBlocks: dag.blocks.size })).toEqual(refused('more than'))
    const biggest = Math.max(...[...dag.blocks.values()].map((bytes) => bytes.length))
    expect(await readCarFolder(car, { ...BOUNDS, maxBlockBytes: biggest - 1 })).toEqual(refused('over'))
  })

  it('refuses a root that is no UnixFS folder or file, a block of a kind this build does not take and a folder too deep', async () => {
    const symlink = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'symlink', data: new TextEncoder().encode('/etc/passwd') }).marshal(), []))
    const symlinkCid = CID.createV1(dagPb.code, await sha256.digest(symlink))
    expect(await readCarFolder(carOf([symlinkCid], [[symlinkCid, symlink]]), BOUNDS)).toEqual(refused('not a UnixFS folder or file'))
    const bare = dagPb.encode(dagPb.createNode(Uint8Array.from([0xff, 0xff]), []))
    const bareCid = CID.createV1(dagPb.code, await sha256.digest(bare))
    expect(await readCarFolder(carOf([bareCid], [[bareCid, bare]]), BOUNDS)).toEqual(refused('not a UnixFS folder or file'))
    const junk = Uint8Array.from([1, 2, 3])
    const junkCid = CID.createV1(0x71, await sha256.digest(junk))
    expect(await readCarFolder(carOf([junkCid], [[junkCid, junk]]), BOUNDS)).toEqual(refused('is not dag-pb or raw'))

    // A chain of folders, each holding the next, past the depth a read walks.
    const leaf = new TextEncoder().encode('z')
    let tip: CID = CID.createV1(raw.code, await sha256.digest(leaf))
    const blocks: Array<readonly [CID, Uint8Array]> = [[tip, leaf]]
    for (let level = 0; level < 70; level += 1) {
      const folder = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('d', 1, tip)]))
      tip = CID.createV1(dagPb.code, await sha256.digest(folder))
      blocks.push([tip, folder])
    }
    expect(await readCarFolder(carOf([tip], blocks.reverse()), BOUNDS)).toEqual(refused('deeper than'))
  })

  it('lets its blocks go when dropped, so that a read after it finds none', async () => {
    const dag = await buildDag(SITE)
    const read = await readCarFolder(carOfDag(dag), BOUNDS)
    if (!read.ok) throw new Error(read.reason)
    const reader = carBlockReader(read.folder)
    expect(await reader.get(dag.root, signal, () => {})).toEqual(dag.blocks.get(dag.root.toString()))
    read.folder.drop()
    expect(read.folder.blocks.size).toBe(0)
    await expect(reader.get(dag.root, signal, () => {})).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('reads a block that the CAR lacks as unavailable and asks no one for it', async () => {
    const read = await readCarFolder(carOfDag(await buildDag(SITE)), BOUNDS)
    if (!read.ok) throw new Error(read.reason)
    const other = CID.createV1(raw.code, await sha256.digest(new TextEncoder().encode('somewhere else')))
    await expect(carBlockReader(read.folder).get(other, signal, () => {})).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
