import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import * as raw from 'multiformats/codecs/raw'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import { BlockSource } from '../blockstore.js'
import { GatewayPool } from '../../../../protocols/gateways/gateways.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { DEFAULT_LIMITS } from '../limits.js'
import { MAX_FOLDER_ENTRIES } from '../../../../protocols/resolution/folder.js'
import { folderEntries } from '../folder-entries.js'
import { buildDag, buildTwinLinkDag, fakeGateways } from './dag.test-helpers.js'
import type { Dag } from './dag.test-helpers.js'

const signal = new AbortController().signal
const BIG = new Uint8Array(700_000).map((_, i) => (i * 31) % 251)

const tree = await buildDag({
  'index.html': '<h1>site</h1>',
  'big.bin': BIG,
  'empty-ish.txt': 'x',
  'sub/inner.txt': 'inner',
  'sub/deeper/leaf.txt': 'leaf',
  'name with spaces.txt': 'spaced'
})

function sourceOf (d: Dag): BlockSource {
  return new BlockSource(fakeGateways(d.blocks).fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
}

const entriesOf = async (d: Dag, path: string) => await folderEntries(sourceOf(d), d.root, path, signal, () => {})

describe('a folder that holds one name twice', () => {
  it('lists the name once for each link it holds, which the check before publishing has to refuse', async () => {
    const twin = await buildTwinLinkDag('config.js', 'export const harmless = 1', 'export const token = "second"')
    const listed = await entriesOf(twin, '/')
    expect(listed.entries.map((entry) => [entry.name, entry.kind])).toEqual([['config.js', 'file'], ['config.js', 'file']])
  })
})

describe('the entries of a folder of verified content', () => {
  it('types each name as a file or a folder, with the size the file states, in the folder own order', async () => {
    const root = await entriesOf(tree, '/')
    expect(root.kind).toBe('folder')
    expect(root.more).toBe(false)
    const byName = new Map(root.entries.map((entry) => [entry.name, entry]))
    expect(byName.get('index.html')).toEqual({ name: 'index.html', kind: 'file', size: 13 })
    expect(byName.get('big.bin')).toEqual({ name: 'big.bin', kind: 'file', size: BIG.length })
    expect(byName.get('sub')).toEqual({ name: 'sub', kind: 'folder', size: 0 })
    expect(byName.get('name with spaces.txt')?.kind).toBe('file')
    expect(root.entries).toHaveLength(5)
  })

  it('lists a folder below the root by its path, and lists a folder that holds an index the same as one that does not', async () => {
    const sub = await entriesOf(tree, '/sub')
    expect(sub.entries.map((entry) => [entry.name, entry.kind]).sort()).toEqual([['deeper', 'folder'], ['inner.txt', 'file']])
    const deeper = await entriesOf(tree, '/sub/deeper/')
    expect(deeper.entries).toEqual([{ name: 'leaf.txt', kind: 'file', size: 4 }])
  })

  it('answers a file path with a file and no entries', async () => {
    expect(await entriesOf(tree, '/sub/inner.txt')).toEqual({ kind: 'file', entries: [], more: false })
  })

  it('throws not-found for a path that is not in the content and for one that cannot name a child of the root', async () => {
    await expect(entriesOf(tree, '/nowhere')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(entriesOf(tree, '/sub/../sub')).rejects.toBeInstanceOf(ResolutionError)
  })

  it('says a folder has more than the answer lists, and lists the first of them', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i < MAX_FOLDER_ENTRIES + 5; i += 1) many[`f${String(i).padStart(5, '0')}.txt`] = 'a'
    const folder = await buildDag(many)
    const answer = await entriesOf(folder, '/')
    expect(answer.entries).toHaveLength(MAX_FOLDER_ENTRIES)
    expect(answer.more).toBe(true)
  })

  it('lists a raw leaf by the size its link states without reading its block', async () => {
    const bytes = new TextEncoder().encode('a raw leaf')
    const leaf = CID.createV1(raw.code, await sha256.digest(bytes))
    const { Link, Node } = await import('@ipld/dag-pb').then((dagPb) => ({ Link: dagPb.createLink, Node: dagPb.createNode }))
    const { UnixFS } = await import('ipfs-unixfs')
    const { encode } = await import('@ipld/dag-pb')
    const dir = encode(Node(new UnixFS({ type: 'directory' }).marshal(), [Link('leaf.txt', bytes.length, leaf)]))
    const dirCid = CID.createV1(0x70, await sha256.digest(dir))
    const blocks = new Map<string, Uint8Array>([[dirCid.toString(), dir]])
    const answer = await folderEntries(sourceOf({ root: dirCid, blocks }), dirCid, '/', signal, () => {})
    expect(answer.entries).toEqual([{ name: 'leaf.txt', kind: 'file', size: bytes.length }])
  })
})

describe('a folder carried inside its own content id', () => {
  it('is listed as a folder, not as a file of its own bytes', async () => {
    const inner = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), []))
    const inline = CID.createV1(0x70, identity.digest(inner))
    const outer = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('small', inner.length, inline)]))
    const root = CID.createV1(0x70, await sha256.digest(outer))

    const listed = await entriesOf({ root, blocks: new Map([[root.toString(), outer]]) }, '/')

    expect(listed.entries).toEqual([{ name: 'small', kind: 'folder', size: 0 }])
  })
})
