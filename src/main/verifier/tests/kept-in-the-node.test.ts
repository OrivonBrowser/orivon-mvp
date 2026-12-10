import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createKeptInTheNode } from '../kept-in-the-node.js'
import { VerifierStore } from '../verifier-store.js'

// The wiring `verifier-subsystem.ts` builds: that what a Delete forgets of a site's code names the partitions anew and is told to whoever was handed them, with nothing asked of the node or of
// the person's pinning service: what the node's page holds in a retired space is its own to let go of.

const SITE = 'https://garden.example'
const OTHER = 'https://orchard.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

function setup () {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-kept-node-')), 'verifier')
  dirs.push(dir)
  const store = new VerifierStore(dir)
  const kept = createKeptInTheNode({ partitions: () => store.codePartitions })
  return { store, kept }
}

describe('what a Delete forgets of a site\'s code, as the process builds it', () => {
  it('names the partitions of a principal that kept anew, and tells of the old ones', async () => {
    const { store, kept } = setup()
    const told: string[] = []
    store.codePartitions.onRetired = (stamp) => { told.push(stamp) }
    store.codePartitions.noteKept(SITE)
    expect(kept.retirementsOf(SITE)).toBe(0)
    await kept.forgetCodeFiles(SITE)
    expect(kept.retirementsOf(SITE)).toBeGreaterThan(0)
    expect(told.length).toBeGreaterThan(0)
    expect(kept.principalsKeepingFor(SITE)).toEqual([SITE])
  })

  it('names those of no other site anew', async () => {
    const { store, kept } = setup()
    store.codePartitions.noteKept(SITE)
    store.codePartitions.noteKept(OTHER)
    await kept.forgetCodeFiles(SITE)
    expect(kept.retirementsOf(SITE)).toBeGreaterThan(0)
    expect(kept.retirementsOf(OTHER)).toBe(0)
  })

  it('names one profile\'s partition anew for the removal of a profile\'s separate storage, and no other', async () => {
    const { store, kept } = setup()
    store.codePartitions.noteKept(SITE)
    await kept.forgetKeptFilesInProfile(SITE, 'nym')
    expect(store.codePartitions.generationOf(SITE, 'nym')).toBe(1)
    expect(store.codePartitions.generationOf(SITE)).toBe(0)
  })
})
