import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { ForgetStats } from '../forgotten-stats.js'
import { createKeptInTheNode } from '../kept-in-the-node.js'
import { VerifierStore } from '../verifier-store.js'

// The wiring `verifier-subsystem.ts` builds: that what a Delete forgets reaches the node's announces, the lasting addresses and the told listeners.

const SITE = 'https://garden.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

function setup (announcing = true) {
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
    pins: async () => ({ ok: true, pins: [] }),
    unpin: async () => ({ ok: true, pin: { cid: 'x' } }),
    send: async () => undefined,
    publish: publish as never,
    announcing: () => announcing,
    nodeReady: () => true,
    profileOf: () => undefined,
    barredOf: () => false,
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
