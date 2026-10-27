import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { CodePartitions, MAX_KEEPING_PRINCIPALS, MAX_RETIRED_PARTITIONS, createCodeFilesForgetter } from '../code-partitions.js'
import { VerifierStore } from '../verifier-store.js'

const SITE = 'https://tracker.example'
const INTEGRATION = 'integration:https://tracker.example#feed'
const dirs: string[] = []

function fresh (): { dir: string, parts: CodePartitions } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-partitions-')), 'verifier')
  dirs.push(dir)
  return { dir, parts: new CodePartitions(dir, () => 'a'.repeat(64)) }
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

describe('the principals recorded as keepers', () => {
  it('records a site principal of 200 characters, the longest the host admits', () => {
    const { parts } = fresh()
    const long = `https://${'a'.repeat(192)}`
    expect(long.length).toBe(200)
    parts.noteKept(long)
    expect(parts.hasKept(long)).toBe(true)
    const tooLong = `${long}a`
    parts.noteKept(tooLong)
    expect(parts.hasKept(tooLong)).toBe(false)
  })
})

describe('the generation of a principal\'s partition', () => {
  it('is 0 until the principal is retired, then rises by one each time, for that principal alone', () => {
    const { parts } = fresh()
    expect(parts.generationOf(SITE)).toBe(0)
    parts.retire(SITE)
    expect(parts.generationOf(SITE)).toBe(1)
    parts.retire(SITE)
    expect(parts.generationOf(SITE)).toBe(2)
    expect(parts.generationOf(INTEGRATION)).toBe(0)
    expect(parts.generationOf('https://other.example')).toBe(0)
  })

  it('is kept between runs, and the file names no site', () => {
    const { dir, parts } = fresh()
    parts.noteKept(SITE)
    parts.retire(SITE)
    parts.retire(INTEGRATION)
    const text = readFileSync(join(dir, 'code-partitions.json'), 'utf8')
    expect(JSON.parse(text).generations).not.toHaveProperty(SITE)
    expect(Object.keys(JSON.parse(text).generations).every((key) => /^[0-9a-f]{64}$/.test(key))).toBe(true)
    expect(text).not.toContain('tracker.example')
    const again = new CodePartitions(dir, () => 'a'.repeat(64))
    expect(again.generationOf(SITE)).toBe(1)
    expect(again.generationOf(INTEGRATION)).toBe(1)
  })

  it('is not read back under another salt', () => {
    const { dir, parts } = fresh()
    parts.retire(SITE)
    expect(new CodePartitions(dir, () => 'b'.repeat(64)).generationOf(SITE)).toBe(0)
  })

  it('is forgotten with the partition salt, and so is the record of who kept something', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-partitions-')), 'verifier')
    dirs.push(dir)
    const store = new VerifierStore(dir)
    store.codePartitions.noteKept(SITE)
    store.codePartitions.retire(INTEGRATION)
    store.codePartitions.noteKept(INTEGRATION)
    expect(store.codePartitions.generationOf(INTEGRATION)).toBe(1)
    store.rotatePartitionSalt()
    expect(store.codePartitions.generationOf(INTEGRATION)).toBe(0)
    expect(store.codePartitions.hasKept(SITE)).toBe(false)
    expect(new VerifierStore(dir).codePartitions.principalsOf(SITE)).toEqual([SITE])
  })

  it('reads a damaged or foreign file as empty and keeps only what is well formed', () => {
    const { dir, parts } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'code-partitions.json'), '{not json')
    expect(parts.generationOf(SITE)).toBe(0)
    const { dir: dir2 } = fresh()
    mkdirSync(dir2, { recursive: true })
    const key = new CodePartitions(dir2, () => 'a'.repeat(64))
    key.retire(SITE)
    const stored = JSON.parse(readFileSync(join(dir2, 'code-partitions.json'), 'utf8')) as { generations: Record<string, number> }
    writeFileSync(join(dir2, 'code-partitions.json'), JSON.stringify({ generations: { ...stored.generations, short: 4, [`${'c'.repeat(64)}`]: -2, [`${'d'.repeat(64)}`]: 1.5 }, kept: [SITE, 'internal:browser', 'https://a#b', 7, `https://${'x'.repeat(200)}.example`] }))
    const read = new CodePartitions(dir2, () => 'a'.repeat(64))
    expect(read.generationOf(SITE)).toBe(1)
    expect(read.principalsOf('https://nobody.example')).toEqual(['https://nobody.example'])
    expect(read.principalsOf(SITE)).toEqual([SITE])
    expect(read.hasKept(SITE)).toBe(true)
    expect(read.hasKept('internal:browser')).toBe(false)
  })

  it('drops the oldest generation past its cap, and the oldest principal that kept something', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    const hashes = Array.from({ length: MAX_RETIRED_PARTITIONS + 1 }, (_, at) => at.toString(16).padStart(64, '0'))
    const kept = Array.from({ length: MAX_KEEPING_PRINCIPALS + 1 }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: Object.fromEntries(hashes.map((hash) => [hash, 1])), kept }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    parts.retire(SITE)
    parts.noteKept('https://newest.example')
    const stored = JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { generations: Record<string, number>, kept: string[] }
    expect(Object.keys(stored.generations)).toHaveLength(MAX_RETIRED_PARTITIONS)
    expect(Object.keys(stored.generations)).not.toContain(hashes[0])
    expect(stored.kept).toHaveLength(MAX_KEEPING_PRINCIPALS)
    expect(stored.kept).not.toContain('https://site0.example')
    expect(stored.kept.at(-1)).toBe('https://newest.example')
  })
})

describe('who asked the node to keep something', () => {
  it('records a site and an integration once each, and lists those of one origin and no other', () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    parts.noteKept('integration:https://other.example#feed')
    parts.noteKept('https://other.example')
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(parts.principalsOf('https://other.example')).toEqual(['https://other.example', 'integration:https://other.example#feed'])
    expect(parts.principalsOf('https://never-kept.example')).toEqual(['https://never-kept.example'])
  })

  it('lists the site\'s own principal first even when only an integration of it kept something', () => {
    const { parts } = fresh()
    parts.noteKept(INTEGRATION)
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
  })

  it('records no internal caller and nothing that is not a principal', () => {
    const { parts } = fresh()
    parts.noteKept('internal:browser')
    parts.noteKept('not a principal#1')
    expect(parts.hasKept('internal:browser')).toBe(false)
    expect(parts.hasKept('not a principal#1')).toBe(false)
  })

  it('is kept between runs, and a principal retired is no longer in it', () => {
    const { dir, parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasKept(SITE)).toBe(true)
    parts.retire(SITE)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).principalsOf(SITE)).toEqual([SITE, INTEGRATION])
  })
})

/** A node as the host reaches it: pins per partition name, the generation of each principal read from the store. */
function fakeNode (parts: CodePartitions, held: Map<string, Set<string>>) {
  const nameOf = (principal: string): string => `${principal}@${String(parts.generationOf(principal))}`
  const pins = vi.fn(async (principal: string): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [...(held.get(nameOf(principal)) ?? [])].map((cid) => ({ cid })) }))
  const unpin = vi.fn(async (principal: string, cid: string): Promise<HostReplies['ipfs-pin']> => {
    const mine = held.get(nameOf(principal))
    if (mine?.delete(cid) !== true) return { ok: false, failure: 'not-found', reason: 'no such pin' }
    return { ok: true, pin: { cid } }
  })
  return { pins, unpin, nameOf }
}

describe('forgetting what a principal\'s code kept in the node', () => {
  it('lets go of every pin the principal made and then names the partition anew, so the same cids are no longer there', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    held.set(node.nameOf(SITE), new Set(['bafy1', 'bafy2', 'bafy3']))
    held.set(node.nameOf('https://other.example'), new Set(['bafy1']))
    await createCodeFilesForgetter({ partitions: () => parts, pins: node.pins, unpin: node.unpin })(SITE)
    expect(node.unpin.mock.calls.map((call) => call[1]).sort()).toEqual(['bafy1', 'bafy2', 'bafy3'])
    expect(held.get(`${SITE}@0`)?.size).toBe(0)
    expect(held.get('https://other.example@0')?.size).toBe(1)
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(await node.pins(SITE)).toEqual({ ok: true, pins: [] })
  })

  it('lists again until the node lists none, so a list cut short at the most it holds is not the end', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pending = [['a', 'b'], ['c'], []]
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: (pending.shift() ?? []).map((cid) => ({ cid })) }))
    const unpin = vi.fn(async (_principal: string, cid: string): Promise<HostReplies['ipfs-pin']> => ({ ok: true, pin: { cid } }))
    await createCodeFilesForgetter({ partitions: () => parts, pins, unpin })(SITE)
    expect(pins).toHaveBeenCalledTimes(3)
    expect(unpin.mock.calls.map((call) => call[1])).toEqual(['a', 'b', 'c'])
  })

  it('stops when a round lets go of nothing, and still names the partition anew', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'ghost' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'not-found', reason: 'no such pin' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, pins, unpin })(SITE)).resolves.toBeUndefined()
    expect(pins).toHaveBeenCalledTimes(1)
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('does not reach the node for a principal that asked it to keep nothing, but names its partition anew', async () => {
    const { parts } = fresh()
    const pins = vi.fn()
    const unpin = vi.fn()
    await createCodeFilesForgetter({ partitions: () => parts, pins, unpin })(SITE)
    expect(pins).not.toHaveBeenCalled()
    expect(unpin).not.toHaveBeenCalled()
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the partition anew and says so when the node cannot be asked', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: false, failure: 'unavailable', reason: 'the IPFS node is off' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, pins, unpin: vi.fn() })(SITE)).rejects.toThrow('the IPFS node is off')
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
  })

  it('names the partition anew and says so when the host does not answer', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => { throw new Error('the verifier has not started') })
    await expect(createCodeFilesForgetter({ partitions: () => parts, pins, unpin: vi.fn() })(SITE)).rejects.toThrow('has not started')
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the partition anew and says so when a pin cannot be let go of', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'a' }, { cid: 'b' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'unavailable', reason: 'the node answered 500' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, pins, unpin })(SITE)).rejects.toThrow('the node answered 500')
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('forgets an integration without touching the site\'s own partition', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    held.set(node.nameOf(SITE), new Set(['site-file']))
    held.set(node.nameOf(INTEGRATION), new Set(['integration-file']))
    await createCodeFilesForgetter({ partitions: () => parts, pins: node.pins, unpin: node.unpin })(INTEGRATION)
    expect(held.get(`${SITE}@0`)).toEqual(new Set(['site-file']))
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.generationOf(INTEGRATION)).toBe(1)
  })
})
