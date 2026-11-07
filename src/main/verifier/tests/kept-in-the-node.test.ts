import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { Profile } from '../../route/site-partition.js'
import { ForgetStats } from '../forgotten-stats.js'
import { createKeptInTheNode } from '../kept-in-the-node.js'
import { VerifierStore } from '../verifier-store.js'

// The wiring `verifier-subsystem.ts` builds: that what a Delete forgets reaches the node's announces, the lasting addresses and the told listeners.

const SITE = 'https://garden.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

interface Wiring {
  readonly pins?: (principal: string, profile: Profile | undefined) => HostReplies['ipfs-pins']
  readonly profileOf?: (origin: string, webContentsId?: number) => Profile | undefined
  readonly barredOf?: (origin: string, webContentsId?: number) => boolean
}

function setup (announcing = true, wiring: Wiring = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-kept-node-')), 'verifier')
  dirs.push(dir)
  const store = new VerifierStore(dir)
  const published: string[] = []
  const changed = vi.fn()
  const publish = vi.fn(async (_principal: string, _profile: unknown, op: { op: string }): Promise<HostReplies['ipfs-publish']> => {
    published.push(op.op)
    if (op.op === 'provided') return { ok: true, published: { op: 'provided', provided: [], reachable: true } }
    if (op.op === 'keys') return { ok: true, published: { op: 'keys', keys: [] } }
    return { ok: false, failure: 'not-found', reason: 'none' }
  })
  const stats = new ForgetStats(() => {})
  const kept = createKeptInTheNode({
    partitions: () => store.codePartitions,
    listening: () => false,
    pins: async (principal, profile) => wiring.pins?.(principal, profile) ?? { ok: true, pins: [] },
    unpin: async () => ({ ok: true, pin: { cid: 'x' } }),
    send: async () => undefined,
    publish: publish as never,
    announcing: () => announcing,
    nodeReady: () => true,
    profileOf: wiring.profileOf ?? (() => undefined),
    barredOf: wiring.barredOf ?? (() => false),
    keyed: () => store.keyedPrincipals,
    stats,
    changed
  })
  return { store, kept, published, changed, publish }
}

describe('what a Delete forgets of a site\'s code, as the process builds it', () => {
  it('asks the node about the announces of a principal that announced, tells the listeners, and retires the partitions', async () => {
    const { store, kept, published, changed } = setup()
    store.codePartitions.noteKept(SITE)
    store.codePartitions.noteAnnounced(SITE)
    await kept.forgetCodeFiles(SITE)
    expect(published).toContain('provided')
    expect(changed).toHaveBeenCalled()
    expect(kept.retirementsOf(SITE)).toBeGreaterThan(0)
  })

  it('asks the node nothing about announces while announcing is off', async () => {
    const { store, kept, publish } = setup(false)
    store.codePartitions.noteKept(SITE)
    store.codePartitions.noteAnnounced(SITE)
    await kept.forgetCodeFiles(SITE)
    expect(publish).not.toHaveBeenCalled()
  })

  it('forgets the lasting addresses of a principal the record names, which clearing cached data left', async () => {
    const { store, kept, published } = setup()
    store.keyedPrincipals.note(SITE)
    store.rotatePartitionSalt()
    expect(kept.principalsKeepingFor(SITE)).toEqual([SITE])
    expect(kept.keys.principalsOf(SITE)).toEqual([SITE])
    await expect(kept.keys.forget(SITE)).resolves.toBe('gone')
    expect(published).toContain('keys')
    expect(kept.keys.principalsOf(SITE)).toEqual([])
  })
})

describe('which folders another caller keeps, for a caller that stopped announcing one', () => {
  const OTHER = 'https://other.example'
  const FOLDER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const pinsOf = (held: Record<string, string[]>) => (principal: string, profile: Profile | undefined): HostReplies['ipfs-pins'] => ({
    ok: true,
    pins: (held[`${principal}|${profile ?? 'shared'}`] ?? []).map((cid) => ({ cid }))
  })

  it('counts a folder another site pins in the shared partition, for a call that named no origin', async () => {
    const { store, kept } = setup(true, { pins: pinsOf({ [`${OTHER}|shared`]: [FOLDER] }) })
    store.codePartitions.noteKept(OTHER)
    const held = await kept.keptByOthersOf({ caller: SITE, origin: undefined, sender: undefined })([FOLDER])
    expect([...held ?? []]).toEqual([FOLDER])
  })

  it('does not count the caller\'s own pin in the partition its call ran in, and counts it in another', async () => {
    const own = { [`${SITE}|nym`]: [FOLDER] }
    const inNym = setup(true, { pins: pinsOf(own), profileOf: () => 'nym' })
    inNym.store.codePartitions.noteKept(SITE)
    expect([...await inNym.kept.keptByOthersOf({ caller: SITE, origin: SITE, sender: 7 })([FOLDER]) ?? ['unknown']]).toEqual([])
    const inDirect = setup(true, { pins: pinsOf(own), profileOf: () => 'direct' })
    inDirect.store.codePartitions.noteKept(SITE)
    expect([...await inDirect.kept.keptByOthersOf({ caller: SITE, origin: SITE, sender: 7 })([FOLDER]) ?? []]).toEqual([FOLDER])
  })

  it('names the profile from the origin and the tab the call ran in', async () => {
    const seen: unknown[][] = []
    const { kept } = setup(true, { profileOf: (...args) => { seen.push(args); return undefined } })
    await kept.keptByOthersOf({ caller: SITE, origin: SITE, sender: 7 })([FOLDER])
    expect(seen).toEqual([[SITE, 7]])
  })

  it('cannot tell, and spares every folder, when the tab\'s tunnel cannot carry the page', async () => {
    const { store, kept } = setup(true, { pins: pinsOf({ [`${OTHER}|shared`]: [FOLDER] }), barredOf: () => true })
    store.codePartitions.noteKept(OTHER)
    await expect(kept.keptByOthersOf({ caller: SITE, origin: SITE, sender: 7 })([FOLDER])).resolves.toBeUndefined()
  })

  it('cannot tell when the profile of the call cannot be named', async () => {
    const { kept } = setup(true, { profileOf: () => { throw new Error('the tab is gone') } })
    await expect(kept.keptByOthersOf({ caller: SITE, origin: SITE, sender: 7 })([FOLDER])).resolves.toBeUndefined()
  })
})
