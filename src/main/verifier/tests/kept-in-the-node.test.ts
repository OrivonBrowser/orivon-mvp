import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { Profile } from '../../route/site-partition.js'
import { createKeptInTheNode } from '../kept-in-the-node.js'
import { VerifierStore } from '../verifier-store.js'

// The wiring `verifier-subsystem.ts` builds: that what a Delete forgets of a site's code reaches the node's pins and the person's pinning service, and the partitions are named anew.

const SITE = 'https://garden.example'
const OTHER = 'https://orchard.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

const FOLDER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function setup (held: (principal: string, profile: Profile | undefined) => readonly string[], release?: (cids: readonly string[], others: (cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>) => Promise<string | undefined>) {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-kept-node-')), 'verifier')
  dirs.push(dir)
  const store = new VerifierStore(dir)
  const gone = new Set<string>()
  const unpinned: string[] = []
  const kept = createKeptInTheNode({
    partitions: () => store.codePartitions,
    pins: async (principal, profile): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: held(principal, profile).filter((cid) => !gone.has(`${principal}|${cid}`)).map((cid) => ({ cid })) }),
    unpin: vi.fn(async (principal: string, _profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => { gone.add(`${principal}|${cid}`); unpinned.push(cid); return { ok: true, pin: { cid } } }),
    ...(release === undefined ? {} : { release })
  })
  return { store, kept, unpinned }
}

describe('what a Delete forgets of a site\'s code, as the process builds it', () => {
  it('lets go of the pins of a principal that kept, and names its partitions anew, with nothing asked of the node about announces or lasting addresses', async () => {
    const { store, kept, unpinned } = setup((principal, profile) => principal === SITE && profile === undefined ? [FOLDER] : [])
    store.codePartitions.noteKept(SITE)
    await kept.forgetCodeFiles(SITE)
    expect(unpinned).toEqual([FOLDER])
    expect(kept.retirementsOf(SITE)).toBeGreaterThan(0)
  })

  it('asks the pinning service to let go of a folder the site kept unless another site keeps it too', async () => {
    const asked: Array<ReadonlySet<string> | undefined> = []
    const release = async (cids: readonly string[], others: (cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>): Promise<string | undefined> => { asked.push(await others(cids)); return undefined }
    const { store, kept } = setup((principal, profile) => profile === undefined && (principal === SITE || principal === OTHER) ? [FOLDER] : [], release)
    store.codePartitions.noteKept(SITE)
    store.codePartitions.noteKept(OTHER)
    await kept.forgetCodeFiles(SITE)
    expect(asked).toHaveLength(1)
    expect([...asked[0] ?? []]).toEqual([FOLDER])
  })

  it('lets a folder go at the service when no other site keeps it', async () => {
    const asked: Array<ReadonlySet<string> | undefined> = []
    const release = async (cids: readonly string[], others: (cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>): Promise<string | undefined> => { asked.push(await others(cids)); return undefined }
    const { store, kept } = setup((principal, profile) => principal === SITE && profile === undefined ? [FOLDER] : [], release)
    store.codePartitions.noteKept(SITE)
    await kept.forgetCodeFiles(SITE)
    expect(asked).toHaveLength(1)
    expect([...asked[0] ?? []]).toEqual([])
  })
})
