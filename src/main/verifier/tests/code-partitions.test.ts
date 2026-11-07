import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { CodePartitions, MAX_KEEPING_PRINCIPALS, MAX_RETIRED_PARTITIONS, createCodeFilesForgetter, createOriginProfileForgetter, createProfileFilesForgetter } from '../code-partitions.js'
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

  it('counts the retirements of every partition of the principal, the shared one and each profile\'s', () => {
    const { parts } = fresh()
    expect(parts.retirementsOf(SITE)).toBe(0)
    parts.retire(SITE)
    expect(parts.retirementsOf(SITE)).toBe(1)
    parts.retire(SITE, PROFILES[0])
    expect(parts.retirementsOf(SITE)).toBe(2)
    expect(parts.retirementsOf(INTEGRATION)).toBe(0)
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

  it('records an extension that kept something and lists it under no site', () => {
    const { parts } = fresh()
    const extension = `chrome-extension://${'a'.repeat(32)}`
    parts.noteKept(extension)
    expect(parts.hasKept(extension)).toBe(true)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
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

describe('who asked the node to announce a root', () => {
  it('records a site and an integration, and no internal caller or text that is no principal', () => {
    const { parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.noteAnnounced(INTEGRATION)
    parts.noteAnnounced('internal:browser')
    parts.noteAnnounced('not a principal#1')
    expect(parts.hasAnnounced(SITE)).toBe(true)
    expect(parts.hasAnnounced(INTEGRATION)).toBe(true)
    expect(parts.hasAnnounced('internal:browser')).toBe(false)
    expect(parts.hasAnnounced('not a principal#1')).toBe(false)
    expect(parts.hasAnnounced('https://never-announced.example')).toBe(false)
  })

  it('is kept between runs, and is not what asking to keep records', () => {
    const { dir, parts } = fresh()
    parts.noteAnnounced(SITE)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(true)
    parts.noteKept(INTEGRATION)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(INTEGRATION)).toBe(false)
  })

  it('ends with the principal\'s retirement in the shared partition, and not with one inside a profile', () => {
    const { dir, parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.retire(SITE, 'nym')
    expect(parts.hasAnnounced(SITE)).toBe(true)
    parts.retire(SITE)
    expect(parts.hasAnnounced(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(false)
  })

  it('is emptied with the rest when cached data is cleared', () => {
    const { parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.clear()
    expect(parts.hasAnnounced(SITE)).toBe(false)
  })

  it('throws when it cannot be written, so an announce the Delete could not find again is never asked for', () => {
    const { dir, parts } = fresh()
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(dir, `code-partitions.json.${String(process.pid)}.tmp`))
    expect(() => { parts.noteAnnounced(SITE) }).toThrow()
  })

  it('reads a file written before the set existed as having none, and a damaged member as none', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: {}, kept: [SITE] }))
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(false)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ announced: [SITE, 7, 'internal:browser', { a: 1 }] }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    expect(parts.hasAnnounced(SITE)).toBe(true)
    expect(parts.hasAnnounced('internal:browser')).toBe(false)
  })

  it('keeps the newest past its cap', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    const announced = Array.from({ length: MAX_KEEPING_PRINCIPALS }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ announced }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    parts.noteAnnounced('https://newest.example')
    expect(parts.hasAnnounced('https://site0.example')).toBe(false)
    expect(parts.hasAnnounced('https://site1.example')).toBe(true)
    expect(parts.hasAnnounced('https://newest.example')).toBe(true)
    const stored = JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { announced: string[] }
    expect(stored.announced).toHaveLength(MAX_KEEPING_PRINCIPALS)
  })
})

/** A node as the host reaches it: pins per partition name (the profile, when there is one, then the principal and its generation, read from the store). */
function fakeNode (parts: CodePartitions, held: Map<string, Set<string>>) {
  const nameOf = (principal: string, profile?: Profile): string => `${profile === undefined ? '' : `${profile}:`}${principal}@${String(parts.generationOf(principal, profile))}`
  const pins = vi.fn(async (principal: string, profile?: Profile): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [...(held.get(nameOf(principal, profile)) ?? [])].map((cid) => ({ cid })) }))
  const unpin = vi.fn(async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => {
    const mine = held.get(nameOf(principal, profile))
    if (mine?.delete(cid) !== true) return { ok: false, failure: 'not-found', reason: 'no such pin' }
    return { ok: true, pin: { cid } }
  })
  return { pins, unpin, nameOf }
}

/** Every partition the browser names for a principal: the shared one, then each profile's. */
const EVERY_PARTITION: readonly (Profile | undefined)[] = [undefined, ...PROFILES]

describe('forgetting what a principal\'s code kept in the node', () => {
  it('lets go of every pin the principal made and then names the partition anew, so the same cids are no longer there', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    held.set(node.nameOf(SITE), new Set(['bafy1', 'bafy2', 'bafy3']))
    held.set(node.nameOf('https://other.example'), new Set(['bafy1']))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: node.pins, unpin: node.unpin })(SITE)
    expect(node.unpin.mock.calls.map((call) => call[2]).sort()).toEqual(['bafy1', 'bafy2', 'bafy3'])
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
    const unpin = vi.fn(async (_principal: string, _profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => ({ ok: true, pin: { cid } }))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin })(SITE)
    // Three lists of the shared partition, then one of each profile's, which the node lists empty.
    expect(pins).toHaveBeenCalledTimes(3 + PROFILES.length)
    expect(unpin.mock.calls.map((call) => call[2])).toEqual(['a', 'b', 'c'])
  })

  it('stops when a round lets go of nothing, and still names the partition anew', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'ghost' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'not-found', reason: 'no such pin' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin })(SITE)).resolves.toBeUndefined()
    // Once for each partition: the round that lets go of nothing ends that partition, not the others.
    expect(pins).toHaveBeenCalledTimes(EVERY_PARTITION.length)
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('does not reach the node for a principal that asked it to keep nothing, but names its partition anew', async () => {
    const { parts } = fresh()
    const pins = vi.fn()
    const unpin = vi.fn()
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin })(SITE)
    expect(pins).not.toHaveBeenCalled()
    expect(unpin).not.toHaveBeenCalled()
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the partition anew and says so when the node cannot be asked', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: false, failure: 'unavailable', reason: 'the IPFS node is off' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin: vi.fn() })(SITE)).rejects.toThrow('the IPFS node is off')
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
  })

  it('names the partition anew and says so when the host does not answer', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => { throw new Error('the verifier has not started') })
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin: vi.fn() })(SITE)).rejects.toThrow('has not started')
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the partition anew and says so when a pin cannot be let go of', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'a' }, { cid: 'b' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'unavailable', reason: 'the node answered 500' }))
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin })(SITE)).rejects.toThrow('the node answered 500')
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the shared partition and every profile\'s anew, so the blocks cached in any of them are out of reach', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] })), unpin: vi.fn() })(SITE)
    for (const profile of EVERY_PARTITION) expect(parts.generationOf(SITE, profile)).toBe(1)
    expect(parts.generationOf(INTEGRATION, 'nym')).toBe(0)
    expect(parts.hasKept(SITE)).toBe(false)
  })

  it('takes a partition the host refuses for one that holds nothing, and goes on to the next', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (_principal: string, profile: Profile | undefined): Promise<HostReplies['ipfs-pins']> => profile === undefined
      ? { ok: false, failure: 'refused', reason: 'that partition is not one the host keeps in' }
      : { ok: true, pins: [] })
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin: vi.fn() })(SITE)).resolves.toBeUndefined()
    expect(pins).toHaveBeenCalledTimes(EVERY_PARTITION.length)
  })

  it('goes on to the later profiles when one answers a failure that is not the node being unavailable, and says the first reason', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    held.set(node.nameOf(SITE), new Set(['a']))
    held.set(node.nameOf(SITE, 'socks5'), new Set(['b']))
    held.set(node.nameOf(SITE, 'direct'), new Set(['c']))
    const unpin = vi.fn(async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => profile === undefined
      ? { ok: false, failure: 'limit', reason: 'too many at once' }
      : await node.unpin(principal, profile, cid))
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: node.pins, unpin })(SITE)).rejects.toThrow('too many at once')
    expect(held.get(`socks5:${SITE}@0`)?.size).toBe(0)
    expect(held.get(`direct:${SITE}@0`)?.size).toBe(0)
    for (const profile of EVERY_PARTITION) expect(parts.generationOf(SITE, profile)).toBe(1)
  })

  it('forgets an integration without touching the site\'s own partition', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    held.set(node.nameOf(SITE), new Set(['site-file']))
    held.set(node.nameOf(INTEGRATION), new Set(['integration-file']))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: node.pins, unpin: node.unpin })(INTEGRATION)
    expect(held.get(`${SITE}@0`)).toEqual(new Set(['site-file']))
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.generationOf(INTEGRATION)).toBe(1)
  })

  it('lets go of the pins a principal kept inside a profile, not only those of the shared partition', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    held.set(node.nameOf(SITE), new Set(['shared']))
    held.set(node.nameOf(SITE, 'nym'), new Set(['in-nym-1', 'in-nym-2']))
    held.set(node.nameOf(SITE, 'socks5'), new Set(['in-proxy']))
    held.set(node.nameOf(SITE, 'direct'), new Set(['in-direct']))
    held.set(node.nameOf('https://other.example', 'nym'), new Set(['theirs']))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: node.pins, unpin: node.unpin })(SITE)
    expect(node.unpin.mock.calls.map((call) => call[2]).sort()).toEqual(['in-direct', 'in-nym-1', 'in-nym-2', 'in-proxy', 'shared'])
    for (const name of [`${SITE}@0`, `nym:${SITE}@0`, `socks5:${SITE}@0`, `direct:${SITE}@0`]) expect(held.get(name)?.size).toBe(0)
    expect(held.get('nym:https://other.example@0')).toEqual(new Set(['theirs']))
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('asks the partitions of the list it is given and no others, whichever profile the site runs in now', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (_principal: string, _profile: Profile | undefined): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] }))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: [undefined, 'socks5'], pins, unpin: vi.fn() })(SITE)
    expect(pins.mock.calls.map((call) => call[1])).toEqual([undefined, 'socks5'])
  })

  it('stops at the first partition the node cannot be asked about, names the partition anew and says why', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (_principal: string, profile: Profile | undefined): Promise<HostReplies['ipfs-pins']> => profile === 'nym'
      ? { ok: false, failure: 'unavailable', reason: 'the IPFS node is off' }
      : { ok: true, pins: [] })
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins, unpin: vi.fn() })(SITE)).rejects.toThrow('the IPFS node is off')
    expect(pins.mock.calls.map((call) => call[1])).toEqual([undefined, 'nym'])
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('lets go of the pins of a profile named in the list even when the shared partition holds none', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(INTEGRATION)
    held.set(node.nameOf(INTEGRATION, 'direct'), new Set(['kept-direct']))
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION, pins: node.pins, unpin: node.unpin })(INTEGRATION)
    expect(held.get(`direct:${INTEGRATION}@0`)?.size).toBe(0)
  })
})

describe('forgetting what a principal kept inside one profile', () => {
  it('lets go of that profile\'s pins and leaves the shared partition, the other profiles and the generation as they were', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    held.set(node.nameOf(SITE), new Set(['shared']))
    held.set(node.nameOf(SITE, 'nym'), new Set(['in-nym-1', 'in-nym-2']))
    held.set(node.nameOf(SITE, 'socks5'), new Set(['in-proxy']))
    await createProfileFilesForgetter({ partitions: () => parts, pins: node.pins, unpin: node.unpin })(SITE, 'nym')
    expect(held.get(`nym:${SITE}@0`)?.size).toBe(0)
    expect(held.get(`${SITE}@0`)).toEqual(new Set(['shared']))
    expect(held.get(`socks5:${SITE}@0`)).toEqual(new Set(['in-proxy']))
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.generationOf(SITE, 'socks5')).toBe(0)
    expect(parts.generationOf(SITE, 'nym')).toBe(1)
    expect(parts.hasKept(SITE)).toBe(true)
  })

  it('names that profile\'s partition anew, so the blocks the node cached there are out of reach, even when a pin could not be let go of', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'a' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'unavailable', reason: 'the node answered 500' }))
    await expect(createProfileFilesForgetter({ partitions: () => parts, pins, unpin })(SITE, 'nym')).rejects.toThrow('the node answered 500')
    expect(parts.generationOf(SITE, 'nym')).toBe(1)
    expect(parts.generationOf(SITE)).toBe(0)
  })

  it('does not reach the node for a principal that asked it to keep nothing', async () => {
    const { parts } = fresh()
    const pins = vi.fn()
    await createProfileFilesForgetter({ partitions: () => parts, pins, unpin: vi.fn() })(SITE, 'nym')
    expect(pins).not.toHaveBeenCalled()
  })

  it('says so when the node cannot be asked or a pin cannot be let go of, and leaves the principal recorded so a later Delete tries again', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const off = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: false, failure: 'unavailable', reason: 'the IPFS node is off' }))
    await expect(createProfileFilesForgetter({ partitions: () => parts, pins: off, unpin: vi.fn() })(SITE, 'nym')).rejects.toThrow('the IPFS node is off')
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [{ cid: 'a' }] }))
    const unpin = vi.fn(async (): Promise<HostReplies['ipfs-pin']> => ({ ok: false, failure: 'unavailable', reason: 'the node answered 500' }))
    await expect(createProfileFilesForgetter({ partitions: () => parts, pins, unpin })(SITE, 'nym')).rejects.toThrow('the node answered 500')
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.generationOf(SITE)).toBe(0)
  })

  it('does not rename the partition of a principal that kept nothing', async () => {
    const { parts } = fresh()
    await createProfileFilesForgetter({ partitions: () => parts, pins: vi.fn(), unpin: vi.fn() })(SITE, 'nym')
    expect(parts.generationOf(SITE, 'nym')).toBe(0)
  })
})

describe('forgetting what a site and its integrations kept inside one profile', () => {
  it('reaches the site\'s own principal and each integration of it that kept something, in that profile only', async () => {
    const { parts } = fresh()
    const held = new Map<string, Set<string>>()
    const node = fakeNode(parts, held)
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    parts.noteKept('https://other.example')
    held.set(node.nameOf(SITE, 'socks5'), new Set(['site-file']))
    held.set(node.nameOf(INTEGRATION, 'socks5'), new Set(['integration-file']))
    held.set(node.nameOf(INTEGRATION, 'nym'), new Set(['integration-in-nym']))
    held.set(node.nameOf('https://other.example', 'socks5'), new Set(['theirs']))
    await createOriginProfileForgetter({ partitions: () => parts, pins: node.pins, unpin: node.unpin })(SITE, 'socks5')
    expect(held.get(`socks5:${SITE}@0`)?.size).toBe(0)
    expect(held.get(`socks5:${INTEGRATION}@0`)?.size).toBe(0)
    expect(held.get(`nym:${INTEGRATION}@0`)).toEqual(new Set(['integration-in-nym']))
    expect(held.get('socks5:https://other.example@0')).toEqual(new Set(['theirs']))
  })

  it('tries every principal when one fails, and throws the first failure', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    const pins = vi.fn(async (principal: string): Promise<HostReplies['ipfs-pins']> => principal === SITE
      ? { ok: false, failure: 'unavailable', reason: 'the IPFS node is off' }
      : { ok: true, pins: [] })
    await expect(createOriginProfileForgetter({ partitions: () => parts, pins, unpin: vi.fn() })(SITE, 'nym')).rejects.toThrow('the IPFS node is off')
    expect(pins.mock.calls.map((call) => call[0])).toEqual([SITE, INTEGRATION])
  })
})
