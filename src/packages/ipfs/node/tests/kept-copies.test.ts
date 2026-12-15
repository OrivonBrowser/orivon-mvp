// The copies of kept folders the node's page makes for a site to open: made only from a folder the caller pins, read from the caller's own space with no network inside the hold of that space, imported into a space
// only the copy's name reaches, never pinned by content id there and never announced, and let go of when the site unpins the folder, when its space is retired, at a clear, past the bounds and at the page's start.
import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import { describe, expect, it, vi } from 'vitest'
import { carRoot } from '../../../../protocols/ipfs/car-root.js'
import { blocksOfCar } from '../../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import type { Dag } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import { MAX_IMPORT_BYTES } from '../../integration/keep-protocol.js'
import { KEPT_SCHEME, isKeptName, keptSpaceOf } from '../../integration/kept-address.js'
import { COPY_ENDINGS } from '../../publish-report.js'
import type { CopyEnding } from '../../publish-report.js'
import { createPublishSection } from '../../main/node-report/publish-section.js'
import { PinTurns } from '../keep.js'
import type { Keeps } from '../keep.js'
import { MAX_COPIES, MAX_COPIES_PER_SPACE, MAX_COPY_BLOCKS, createKeptCopies, notKeptOf } from '../kept-copies.js'
import type { KeptCopiesDeps } from '../kept-copies.js'
import { createKeptSpaces } from '../kept-spaces.js'
import type { NamedReads } from '../named-reads.js'
import { createPublishNotes } from '../publish-notes.js'
import { memoryList } from './memory-list.test-helpers.js'

const spaceNumber = (at: number): string => String(at).padStart(43, '0')
const SPACE = spaceNumber(1)
const OTHER = spaceNumber(2)
const down: CodeReply<never> = { ok: false, failure: 'unavailable', reason: 'the node is down' }

/** A node as the copies see it: the pins of each space, the blocks it holds, and every ask made of it, in order. */
function node (dags: readonly Dag[] = []) {
  const state = {
    up: true,
    pins: new Map<string, Set<string>>(),
    blocks: new Map<string, Uint8Array>(dags.flatMap((dag) => [...dag.blocks])),
    asked: [] as string[],
    reads: [] as Array<{ space: string | undefined, cid: string, network: boolean }>,
    imports: [] as Array<{ space: string, blocks: Array<readonly [string, Uint8Array]> }>
  }
  const turns = new PinTurns()
  const keeps = {
    pins: async (space: string): Promise<CodeReply<{ pins: Array<{ cid: string }> }>> => {
      state.asked.push(`pins ${space}`)
      return state.up ? { ok: true, pins: [...state.pins.get(space) ?? []].map((cid) => ({ cid })) } : down
    },
    pin: async (space: string, cid: string, unpin: boolean): Promise<CodeReply<{ pin: { cid: string } }>> => {
      // A pin let go of is asked of the node once the space is not held, as the keeps do it.
      if (unpin) return await turns.hold(space, async () => {
        state.asked.push(`unpin ${space} ${cid}`)
        if (!state.up) return down
        state.pins.get(space)?.delete(cid)
        return { ok: true as const, pin: { cid } }
      })
      state.asked.push(`pin ${space} ${cid}`)
      if (!state.up) return down
      state.pins.set(space, (state.pins.get(space) ?? new Set()).add(cid))
      return { ok: true, pin: { cid } }
    },
    importCar: async (space: string, bytes: Uint8Array): Promise<CodeReply<{ imported: { cid: string, blocks: number, bytes: number } }>> => {
      state.asked.push(`import ${space}`)
      if (!state.up) return down
      const named = carRoot(bytes)
      if (!named.ok) return { ok: false, failure: 'refused', reason: named.reason }
      const blocks = blocksOfCar(bytes)
      state.imports.push({ space, blocks })
      state.pins.set(space, new Set([named.cid]))
      return { ok: true, imported: { cid: named.cid, blocks: blocks.length, bytes: bytes.length } }
    },
    hold: async <T>(space: string, work: () => Promise<T>): Promise<T> => await turns.hold(space, work)
  }
  const named = {
    block: async (space: string | undefined, cid: string, network: boolean): Promise<CodeReply<{ bytes: Uint8Array }>> => {
      state.reads.push({ space, cid, network })
      const bytes = state.blocks.get(cid)
      return bytes === undefined ? { ok: false, failure: 'not-found', reason: 'the node does not have that block' } : { ok: true, bytes }
    }
  }
  return { state, keeps: keeps as unknown as Keeps, named: named as unknown as NamedReads }
}

function copiesOf (world: ReturnType<typeof node>, over: Partial<KeptCopiesDeps> = {}) {
  const lines = memoryList()
  const released: string[] = []
  const endings: CopyEnding[] = []
  const copies = createKeptCopies({
    keeps: world.keeps,
    named: world.named,
    lines: createKeptSpaces(lines),
    kept: { release: async (spaces) => { released.push(...spaces) } },
    note: (ending) => { endings.push(ending) },
    ...over
  })
  return { copies, lines, released, endings }
}

/** A folder of a few files, pinned in `space` of `world`. */
async function folder (world: ReturnType<typeof node>, space = SPACE, files: Record<string, string> = { 'index.html': '<p>hi</p>', 'css/site.css': 'p { color: red }' }): Promise<Dag> {
  const dag = await buildDag(files)
  for (const [cid, bytes] of dag.blocks) world.state.blocks.set(cid, bytes)
  world.state.pins.set(space, (world.state.pins.get(space) ?? new Set()).add(dag.root.toString()))
  return dag
}

const nameOf = (address: string): string => address.slice(`${KEPT_SCHEME}://`.length)
async function made (copies: ReturnType<typeof createKeptCopies>, caller: string, root: string): Promise<{ address: string, name: string, space: string }> {
  const reply = await copies.make(caller, root)
  if (!reply.ok) throw new Error(`${reply.failure}: ${reply.reason}`)
  const name = nameOf(reply.address)
  return { address: reply.address, name, space: await keptSpaceOf(name) }
}

describe('what a copy is asked of', () => {
  it('refuses a content id that is not a base32 CIDv1 and a call that names no space of a site, and asks the node nothing', async () => {
    const world = node()
    const { copies } = copiesOf(world)
    for (const bad of ['not a content id', '', 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', 'ipfs://bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq']) {
      expect(await copies.make(SPACE, bad), bad).toMatchObject({ ok: false, failure: 'refused' })
    }
    const dag = await folder(world)
    for (const space of ['', 'a'.repeat(42), 'not a stamp']) expect(await copies.make(space, dag.root.toString()), space).toMatchObject({ ok: false, failure: 'refused' })
    expect(world.state.asked).toEqual([])
  })

  it('refuses a folder the caller never kept and one another space pins, asking the node nothing but the caller\'s own pins', async () => {
    const world = node()
    const other = await folder(world, OTHER)
    const never = await buildDag({ 'a.txt': 'never kept by anyone' })
    const { copies, lines } = copiesOf(world)
    for (const root of [other.root.toString(), never.root.toString()]) {
      const reply = await copies.make(SPACE, root)
      expect(reply).toMatchObject({ ok: false, failure: 'refused' })
      expect(notKeptOf(reply)).toBe(true)
    }
    expect(world.state.asked).toEqual([`pins ${SPACE}`, `pins ${SPACE}`])
    expect(world.state.reads).toEqual([])
    expect(world.state.imports).toEqual([])
    expect(lines.stored).toEqual([])
    expect(copies.count()).toBe(0)
  })

  it('tells a node that cannot be asked as unavailable, and a stopped call as the call ending first', async () => {
    const world = node()
    const dag = await folder(world)
    world.state.up = false
    const { copies } = copiesOf(world)
    expect(await copies.make(SPACE, dag.root.toString())).toMatchObject({ ok: false, failure: 'unavailable' })
    world.state.up = true
    const stopped = new AbortController()
    stopped.abort()
    expect(await copies.make(SPACE, dag.root.toString(), stopped.signal)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(world.state.imports).toEqual([])
  })
})

describe('the copy of a folder the caller keeps', () => {
  it('reads every block from the caller\'s own space with no network, imports the folder into a space of its own, never pins by content id there, announces nothing, and answers its address', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies, lines } = copiesOf(world)
    const copy = await made(copies, SPACE, dag.root.toString())
    expect(copy.address).toBe(`ipfskept://${copy.name}`)
    expect(isKeptName(copy.name)).toBe(true)
    // Every block of the folder was read, in the caller's space and never from the network alone.
    expect(world.state.reads.length).toBe(dag.blocks.size)
    expect(new Set(world.state.reads.map((read) => read.space))).toEqual(new Set([SPACE]))
    expect(world.state.reads.every((read) => !read.network)).toBe(true)
    expect(new Set(world.state.reads.map((read) => read.cid))).toEqual(new Set(dag.blocks.keys()))
    // The copy is the same folder, root first, imported into the space of the name.
    expect(world.state.imports).toHaveLength(1)
    expect(world.state.imports[0]?.space).toBe(copy.space)
    expect(world.state.imports[0]?.space).not.toBe(SPACE)
    expect(world.state.imports[0]?.blocks[0]?.[0]).toBe(dag.root.toString())
    expect(new Map(world.state.imports[0]?.blocks)).toEqual(new Map(dag.blocks))
    // Nothing pins the copy's space by content id, and nothing announces.
    expect(world.state.asked.some((ask) => ask.startsWith('pin '))).toBe(false)
    expect(world.state.asked.some((ask) => /provide/.test(ask))).toBe(false)
    // The space was written down before the import, and the copy is held.
    expect(lines.stored).toEqual([copy.space])
    expect(copies.count()).toBe(1)
    expect(world.state.asked.indexOf(`import ${copy.space}`)).toBeGreaterThan(-1)
  })

  it('makes a copy that is never its site\'s space nor another copy\'s, for the same folder asked twice', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies } = copiesOf(world)
    const first = await made(copies, SPACE, dag.root.toString())
    const second = await made(copies, SPACE, dag.root.toString())
    expect(first.name).not.toBe(second.name)
    expect(new Set([first.space, second.space, SPACE]).size).toBe(3)
  })

  it('carries a block no other link names once, and reads an identity block from nowhere', async () => {
    const world = node()
    // A folder whose two names lead to one file, and one link whose hash is the identity: its block is inside the link.
    const bytes = new TextEncoder().encode('twice')
    const leaf = CID.createV1(raw.code, await sha256.digest(bytes))
    const inline = CID.createV1(raw.code, identity.digest(new TextEncoder().encode('in the link')))
    const body = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('a', bytes.length, leaf), dagPb.createLink('b', bytes.length, leaf), dagPb.createLink('c', 11, inline)]))
    const root = CID.createV1(dagPb.code, await sha256.digest(body))
    world.state.blocks.set(root.toString(), body)
    world.state.blocks.set(leaf.toString(), bytes)
    world.state.pins.set(SPACE, new Set([root.toString()]))
    const { copies } = copiesOf(world)
    await made(copies, SPACE, root.toString())
    expect(world.state.reads.map((read) => read.cid).sort()).toEqual([root.toString(), leaf.toString()].sort())
    expect(world.state.imports[0]?.blocks.map(([cid]) => cid)).toEqual([root.toString(), leaf.toString()])
  })

  it('answers a block of a pinned folder that cannot be read as unavailable, imports nothing and lists nothing', async () => {
    const world = node()
    const dag = await folder(world)
    const gone = [...dag.blocks.keys()].find((cid) => cid !== dag.root.toString()) as string
    world.state.blocks.delete(gone)
    const { copies, lines } = copiesOf(world)
    expect(await copies.make(SPACE, dag.root.toString())).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(world.state.imports).toEqual([])
    expect(lines.stored).toEqual([])
  })

  it('answers limit and imports nothing for a folder past 8,192 blocks', async () => {
    const world = node()
    const leaves = await Promise.all(Array.from({ length: MAX_COPY_BLOCKS + 1 }, async (_, at) => {
      const bytes = new TextEncoder().encode(`leaf ${String(at)}`)
      return { bytes, cid: CID.createV1(raw.code, await sha256.digest(bytes)) }
    }))
    for (const { bytes, cid } of leaves) world.state.blocks.set(cid.toString(), bytes)
    const body = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), leaves.map(({ bytes, cid }, at) => dagPb.createLink(`f${String(at)}`, bytes.length, cid))))
    const root = CID.createV1(dagPb.code, await sha256.digest(body))
    world.state.blocks.set(root.toString(), body)
    world.state.pins.set(SPACE, new Set([root.toString()]))
    const { copies, lines } = copiesOf(world)
    expect(await copies.make(SPACE, root.toString())).toMatchObject({ ok: false, failure: 'limit' })
    expect(world.state.imports).toEqual([])
    expect(lines.stored).toEqual([])
  })

  it('answers limit and imports nothing for a folder whose CAR passes 32 MiB', async () => {
    const world = node()
    const mebibyte = 1024 * 1024
    const leaves = await Promise.all(Array.from({ length: 33 }, async (_, at) => {
      const bytes = new Uint8Array(mebibyte).fill(at + 1)
      return { bytes, cid: CID.createV1(raw.code, await sha256.digest(bytes)) }
    }))
    for (const { bytes, cid } of leaves) world.state.blocks.set(cid.toString(), bytes)
    const body = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), leaves.map(({ bytes, cid }, at) => dagPb.createLink(`f${String(at)}`, bytes.length, cid))))
    const root = CID.createV1(dagPb.code, await sha256.digest(body))
    world.state.blocks.set(root.toString(), body)
    world.state.pins.set(SPACE, new Set([root.toString()]))
    const { copies, lines } = copiesOf(world)
    expect(33 * mebibyte).toBeGreaterThan(MAX_IMPORT_BYTES)
    expect(await copies.make(SPACE, root.toString())).toMatchObject({ ok: false, failure: 'limit' })
    expect(world.state.imports).toEqual([])
    expect(lines.stored).toEqual([])
  })

  it('lets go of the copy and lists nothing when the node does not take the import', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies, lines } = copiesOf(world, { keeps: { ...world.keeps, importCar: async () => ({ ok: false, failure: 'unavailable', reason: 'the node answered 500' }) } as unknown as Keeps })
    expect(await copies.make(SPACE, dag.root.toString())).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(lines.stored).toEqual([])
    expect(copies.count()).toBe(0)
  })
})

describe('a pin let go of while its folder is copied', () => {
  it('ends after the copy: the unpin waits for the blocks to be read, and the copy it leaves behind is let go of', async () => {
    const world = node()
    const dag = await folder(world)
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    const reading = world.named.block.bind(world.named)
    let held = false
    const named = { block: async (...args: Parameters<NamedReads['block']>) => { if (!held) { held = true; await gate } return await reading(...args) } } as unknown as NamedReads
    const { copies } = copiesOf(world, { named })
    const copying = made(copies, SPACE, dag.root.toString())
    await vi.waitFor(() => { expect(held).toBe(true) })
    const unpinning = world.keeps.pin(SPACE, dag.root.toString(), true)
    await new Promise((resolve) => setTimeout(resolve, 30))
    // The pin is still there: the unpin has not reached the node.
    expect(world.state.asked.some((ask) => ask.startsWith('unpin'))).toBe(false)
    expect(world.state.pins.get(SPACE)?.has(dag.root.toString())).toBe(true)
    open()
    const copy = await copying
    expect((await unpinning).ok).toBe(true)
    expect(world.state.pins.get(SPACE)?.has(dag.root.toString())).toBe(false)
    expect(world.state.asked.indexOf(`import ${copy.space}`)).toBeLessThan(world.state.asked.findIndex((ask) => ask.startsWith('unpin')))
    await copies.unpinned(SPACE, dag.root.toString())
    expect(world.state.pins.get(copy.space)?.size ?? 0).toBe(0)
    expect(copies.count()).toBe(0)
  })
})

describe('a space retired, or a clear, while a copy is made', () => {
  const gated = (): { gate: Promise<void>, open: () => void } => {
    let open: () => void = () => {}
    return { gate: new Promise<void>((resolve) => { open = resolve }), open: () => { open() } }
  }

  it('ends the copy a site was making when its space was retired: the retirement waits for the copy to reach the book, and counts it retired', async () => {
    const world = node()
    const dag = await folder(world)
    const { gate, open } = gated()
    const reading = world.named.block.bind(world.named)
    let held = false
    const named = { block: async (...args: Parameters<NamedReads['block']>) => { if (!held) { held = true; await gate } return await reading(...args) } } as unknown as NamedReads
    const { copies, lines, endings } = copiesOf(world, { named })
    const copying = made(copies, SPACE, dag.root.toString())
    await vi.waitFor(() => { expect(held).toBe(true) })
    const retiring = copies.retired([SPACE])
    await new Promise((resolve) => setTimeout(resolve, 30))
    open()
    const copy = await copying
    await retiring
    expect(world.state.pins.get(copy.space)?.size ?? 0).toBe(0)
    expect(lines.stored).toEqual([])
    expect(endings).toEqual(['retired'])
    expect(copies.count()).toBe(0)
  })

  it('lets go of a copy that was imported across a clear, which has no line and would outlive every restart, and answers unavailable', async () => {
    const world = node()
    const dag = await folder(world)
    const { gate, open } = gated()
    let importing = false
    const keeps = { ...world.keeps, importCar: async (...args: Parameters<Keeps['importCar']>) => { importing = true; await gate; return await world.keeps.importCar(...args) } } as unknown as Keeps
    const { copies, lines, endings } = copiesOf(world, { keeps })
    const copying = copies.make(SPACE, dag.root.toString())
    await vi.waitFor(() => { expect(importing).toBe(true) })
    // The clear wrote the list empty while the copy was still to be imported: nothing but the copy's maker knows its space.
    expect(await copies.cleared()).toBe(true)
    open()
    expect(await copying).toMatchObject({ ok: false, failure: 'unavailable' })
    const space = world.state.imports[0]?.space as string
    expect(world.state.pins.get(space)?.size ?? 0).toBe(0)
    expect(lines.stored).toEqual([])
    expect(copies.count()).toBe(0)
    expect(endings).toEqual(['cleared'])
    // A copy made after the clear is an ordinary one.
    expect((await copies.make(SPACE, dag.root.toString())).ok).toBe(true)
    expect(copies.count()).toBe(1)
  })
})

describe('letting a copy go', () => {
  it('lets go of the copies of a folder the site unpinned, and of no other copy, striking each line out and counting it unpinned', async () => {
    const world = node()
    const dag = await folder(world)
    const other = await folder(world, SPACE, { 'other.txt': 'a second folder' })
    const { copies, lines, released, endings } = copiesOf(world)
    const gone = await made(copies, SPACE, dag.root.toString())
    const stays = await made(copies, SPACE, other.root.toString())
    await copies.unpinned(SPACE, dag.root.toString())
    expect(world.state.pins.get(gone.space)?.size).toBe(0)
    expect(world.state.pins.get(stays.space)?.size).toBe(1)
    expect(lines.stored).toEqual([stays.space])
    expect(released).toEqual([gone.space])
    expect(endings).toEqual(['unpinned'])
    expect(copies.count()).toBe(1)
  })

  it('lets go of the copies made from a space the browser retired, and of the copies of no other space', async () => {
    const world = node()
    const mine = await folder(world, SPACE)
    const theirs = await folder(world, OTHER)
    const { copies, lines, endings } = copiesOf(world)
    const retired = await made(copies, SPACE, mine.root.toString())
    const kept = await made(copies, OTHER, theirs.root.toString())
    await copies.retired([SPACE])
    expect(world.state.pins.get(retired.space)?.size).toBe(0)
    expect(world.state.pins.get(kept.space)?.size).toBe(1)
    expect(lines.stored).toEqual([kept.space])
    expect(endings).toEqual(['retired'])
  })

  it('writes the list empty at a clear, whatever it held and whether or not the node answers, and asks the node nothing', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies, lines, endings } = copiesOf(world)
    await made(copies, SPACE, dag.root.toString())
    await made(copies, SPACE, dag.root.toString())
    world.state.up = false
    const asked = world.state.asked.length
    expect(await copies.cleared()).toBe(true)
    expect(lines.stored).toEqual([])
    expect(copies.count()).toBe(0)
    expect(endings).toEqual(['cleared', 'cleared'])
    expect(world.state.asked).toHaveLength(asked)
  })

  it('reports a clear that could not write its list as not done, so the browser keeps owing it', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies, lines } = copiesOf(world)
    await made(copies, SPACE, dag.root.toString())
    lines.breakWrites = true
    expect(await copies.cleared()).toBe(false)
  })

  it('evicts the oldest copy of a site past two, and the oldest of all past eight, and never refuses a site for having too many', async () => {
    expect([MAX_COPIES_PER_SPACE, MAX_COPIES]).toEqual([2, 8])
    const world = node()
    const dag = await folder(world)
    const { copies, endings } = copiesOf(world)
    const [first, second, third] = [await made(copies, SPACE, dag.root.toString()), await made(copies, SPACE, dag.root.toString()), await made(copies, SPACE, dag.root.toString())]
    expect(world.state.pins.get(first.space)?.size).toBe(0)
    expect(world.state.pins.get(second.space)?.size).toBe(1)
    expect(world.state.pins.get(third.space)?.size).toBe(1)
    expect(endings).toEqual(['evicted'])
    expect(copies.count()).toBe(2)
    // Four more sites make two each: eight in all, the oldest of them the second of the first site's.
    const sites = [3, 4, 5, 6].map(spaceNumber)
    const made8 = []
    for (const site of sites) {
      await folder(world, site)
      made8.push(await made(copies, site, dag.root.toString()), await made(copies, site, dag.root.toString()))
    }
    expect(copies.count()).toBe(MAX_COPIES)
    expect(world.state.pins.get(second.space)?.size).toBe(0)
    expect(world.state.pins.get(third.space)?.size).toBe(0)
    expect(endings.filter((ending) => ending === 'evicted')).toHaveLength(1 + 2)
    expect(made8.every((copy) => world.state.pins.get(copy.space)?.size === 1)).toBe(true)
  })

  it('keeps the line of a copy the node could not be asked to let go of, and lets go of it when the node is next healthy', async () => {
    const world = node()
    const dag = await folder(world)
    const { copies, lines } = copiesOf(world)
    const copy = await made(copies, SPACE, dag.root.toString())
    world.state.up = false
    await copies.unpinned(SPACE, dag.root.toString())
    expect(lines.stored).toEqual([copy.space])
    expect(world.state.pins.get(copy.space)?.size).toBe(1)
    world.state.up = true
    await copies.retry()
    expect(lines.stored).toEqual([])
    expect(world.state.pins.get(copy.space)?.size).toBe(0)
  })

  it('lets go of every copy a run before it listed, before any copy is made and counted as a restart', async () => {
    const world = node()
    const dag = await folder(world)
    const [old, older] = [spaceNumber(91), spaceNumber(92)]
    world.state.pins.set(old, new Set(['bafkreia']))
    world.state.pins.set(older, new Set(['bafkreib']))
    const lines = memoryList([old, older])
    const endings: CopyEnding[] = []
    let after: () => void = () => {}
    const copies = createKeptCopies({ keeps: world.keeps, named: world.named, lines: createKeptSpaces(lines), after: new Promise<void>((resolve) => { after = resolve }), note: (ending) => { endings.push(ending) } })
    const making = copies.make(SPACE, dag.root.toString())
    await new Promise((resolve) => setTimeout(resolve, 30))
    // Nothing is asked while the page's start has not ended: no copy is made before it.
    expect(world.state.asked).toEqual([])
    after()
    expect((await making).ok).toBe(true)
    const firstRead = world.state.asked.findIndex((ask) => ask.startsWith(`pins ${SPACE}`))
    expect(world.state.asked.findIndex((ask) => ask.startsWith('unpin'))).toBeLessThan(firstRead)
    expect(world.state.asked.filter((ask) => ask.startsWith('unpin')).sort()).toEqual([`unpin ${old} bafkreia`, `unpin ${older} bafkreib`])
    expect(endings).toEqual(['restart', 'restart'])
    expect(lines.stored).toHaveLength(1)
    expect(lines.stored).not.toContain(old)
  })
})

describe('what the copies tell the bug report', () => {
  it('holds counts and closed words only: never a content id, a name or a space', async () => {
    const world = node()
    const dag = await folder(world)
    const section = createPublishSection()
    const lines = memoryList()
    let notes: ReturnType<typeof createPublishNotes> | undefined
    const copies = createKeptCopies({ keeps: world.keeps, named: world.named, lines: createKeptSpaces(lines), note: (ending) => { notes?.note('copies', ending) } })
    notes = createPublishNotes({ kept: () => 0, held: () => false, copies: () => copies.count(), load: () => 1 })
    const first = await made(copies, SPACE, dag.root.toString())
    notes.note('previews', 'ok')
    notes.note('previews', 'not-kept')
    await copies.unpinned(SPACE, dag.root.toString())
    const second = await made(copies, SPACE, dag.root.toString())
    for (const report of notes.reports()) expect(section.take(report)).toBe(true)
    const stated = JSON.stringify(section.read())
    expect(JSON.parse(stated)).toMatchObject({ previews: { ok: 1, 'not-kept': 1 }, copies: { unpinned: 1 }, holds: { copies: 1 } })
    for (const secret of [dag.root.toString(), first.name, first.space, second.name, second.space, SPACE, ...[...dag.blocks.keys()]]) expect(stated).not.toContain(secret)
    expect(COPY_ENDINGS).toEqual(['unpinned', 'retired', 'cleared', 'evicted', 'restart'])
  })
})
