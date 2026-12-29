import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { createForgetSender } from '../../integration-host/forget-sender.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { codePartition } from '../code-partitions.js'
import { createKeptInTheNode } from '../kept-in-the-node.js'
import { createRetiredSpaces } from '../retired-spaces.js'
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

describe('what a Delete says of an integration that kept data under the site\'s stamp', () => {
  const HOST = 'integration:orivon.storage' as Principal

  /** The sender and the store of retired spaces wired as `hosted-providers.ts` wires them, and the site's stamp as the integration was handed it. */
  function wired (noted: 'kept' | 'read' = 'kept') {
    const { store } = setup()
    const spaces = createRetiredSpaces()
    const sender = createForgetSender()
    spaces.listen((retired) => sender.retired(retired), (retired) => sender.owesAsleep(retired))
    store.codePartitions.onRetired = (stamp) => { spaces.tell([stamp]) }
    if (noted === 'kept') store.codePartitions.noteKept(SITE)
    else store.codePartitions.noteRead(SITE)
    const stamp = partitionStoreKey(store.partitionSalt(), partitionOnRoute('direct', codePartition(SITE, 0)))
    sender.handed(HOST, stamp, { keeping: true })
    return { store, sender, stamp, kept: createKeptInTheNode({ partitions: () => store.codePartitions, asleep: (stamps) => spaces.asleep(stamps) }) }
  }

  it('is a rejection, after the partitions are named anew, when the integration does not run: the person is told, and the integration hears the stamp when it starts', async () => {
    const { store, sender, stamp, kept } = wired()
    await expect(kept.forgetCodeFilesForDelete(SITE)).rejects.toThrow(/not reached/)
    expect(store.codePartitions.generationOf(SITE)).toBe(1)
    expect(sender.owes(stamp)).toBe(true)
    const heard: string[][] = []
    sender.attach(HOST, (retired) => { heard.push([...retired]); return true })
    expect(heard).toEqual([[stamp]])
    expect(sender.owesAsleep([stamp])).toBe(false)
  })

  it('is nothing when the integration runs and takes the stamp', async () => {
    const { store, sender, kept } = wired()
    sender.attach(HOST, () => true)
    await expect(kept.forgetCodeFilesForDelete(SITE)).resolves.toBeUndefined()
    expect(store.codePartitions.generationOf(SITE)).toBe(1)
  })

  it('is nothing for the removal of an integration or an extension, which end the host that held it', async () => {
    const { store, kept } = wired()
    await expect(kept.forgetCodeFiles(SITE)).resolves.toBeUndefined()
    expect(store.codePartitions.generationOf(SITE)).toBe(1)
  })

  it('is nothing for a site that only read: what an integration holds for it is a cache its own store ages out', async () => {
    const { store, sender, stamp, kept } = wired('read')
    await expect(kept.forgetCodeFilesForDelete(SITE)).resolves.toBeUndefined()
    expect(store.codePartitions.generationOf(SITE)).toBe(1)
    expect(sender.owes(stamp)).toBe(true)
  })
})
